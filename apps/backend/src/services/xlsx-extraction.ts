import { posix } from "node:path";
import { inflateZipRecord, listZipRecords } from "./skill-bundle-format.ts";

// why: the workbook is parsed whole in memory, so this caps it (a streaming reader would lift it)
export const XLSX_MAX_UNPACKED_BYTES = 100 * 1024 * 1024;

// why: a shared-string reference repeats its whole string, so CSV can far outgrow the XML; above any model cap
export const XLSX_MAX_TEXT_CHARS = 10_000_000;

// why: Excel's own column limit (XFD); a forged reference must not size a huge array
const MAX_COLUMNS = 16_384;

export class XlsxTooLargeError extends Error {}

type XmlTag = {
  name: string;
  attrs: string;
  open: boolean;
  close: boolean;
  textBefore: string;
};

// why: (?![\w.-]) pins the name to one length, so a long unclosed `<name` scans linearly, not O(n²)
function* xmlTags(xml: string): Generator<XmlTag> {
  let last = 0;
  for (const m of xml.matchAll(
    /<(\/?)(?:[\w.-]+:)?([\w.-]+)(?![\w.-])([^<>]*)>/g,
  )) {
    const [whole, slash, name = "", attrs = ""] = m;
    yield {
      name,
      attrs,
      open: slash === "",
      close: slash === "/" || attrs.endsWith("/"),
      textBefore: xml.slice(last, m.index),
    };
    last = m.index + whole.length;
  }
}

const ENTITIES: Record<string, string> = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
};

// why: fromCodePoint throws past U+10FFFF; one bad reference must not sink the workbook
const codePoint = (n: number): string =>
  n <= 0x10ffff ? String.fromCodePoint(n) : "�";

const decodeXml = (s: string): string =>
  s
    .replace(
      /&(?:#x([0-9a-f]+)|#(\d+)|(lt|gt|amp|quot|apos));/gi,
      (_, hex?: string, dec?: string, name?: string) =>
        hex
          ? codePoint(parseInt(hex, 16))
          : dec
            ? codePoint(Number(dec))
            : (ENTITIES[name?.toLowerCase() ?? ""] ?? ""),
    )
    // why: OOXML escapes control characters as _xHHHH_
    .replace(/_x([0-9a-f]{4})_/gi, (_, h: string) =>
      String.fromCharCode(parseInt(h, 16)),
    );

const attr = (attrs: string, name: string): string | undefined => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(
    attrs,
  );
  return m ? decodeXml(m[1] ?? m[2] ?? "") : undefined;
};

const BUILTIN_DATE_FORMATS = new Set([
  14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36,
  45, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58,
]);

// why: a token heuristic, not a format parser; an elapsed [h]/[m]/[s] duration stays a number of days
const isDateFormatCode = (code: string): boolean =>
  !/\[(?:h+|m+|s+)\]/i.test(code) &&
  /[dmyhs]/i.test(code.replace(/"[^"]*"|\\.|[_*].|\[[^\]]*\]/g, ""));

const formatSerialDate = (raw: string, date1904: boolean): string => {
  const serial = Number(raw);
  // why: Excel's 1900 system counts a fictitious 1900-02-29 (serial 60), so earlier serials sit a day early
  const days = serial + (date1904 ? 1462 : serial < 61 ? 1 : 0) - 25569;
  const ms = Math.round(days * 86400) * 1000;
  if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) return raw;
  const iso = new Date(ms).toISOString();
  const date = iso.slice(0, 10);
  const time = iso.slice(11, 19);
  if (serial < 1) return time;
  return time === "00:00:00" ? date : `${date} ${time}`;
};

const columnIndex = (ref: string): number | undefined => {
  const letters = /^[A-Z]{1,3}/i.exec(ref)?.[0];
  if (!letters) return undefined;
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
};

const columnName = (index: number): string => {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
};

const csvCell = (value: string): string =>
  /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

const readSharedStrings = (xml: string): string[] => {
  const strings: string[] = [];
  let current = "";
  let inPhonetic = false;
  for (const tag of xmlTags(xml)) {
    if (tag.name === "rPh") inPhonetic = tag.open && !tag.close;
    else if (tag.name === "t" && !tag.open && !inPhonetic) {
      current += decodeXml(tag.textBefore);
    } else if (tag.name === "si") {
      if (tag.open) current = "";
      if (tag.close) strings.push(current);
    }
  }
  return strings;
};

const readDateStyles = (xml: string): boolean[] => {
  const formats = new Map<number, string>();
  const styleFormats: number[] = [];
  let inCellXfs = false;
  for (const tag of xmlTags(xml)) {
    if (tag.name === "numFmt" && tag.open) {
      formats.set(
        Number(attr(tag.attrs, "numFmtId")),
        attr(tag.attrs, "formatCode") ?? "",
      );
    } else if (tag.name === "cellXfs") {
      inCellXfs = tag.open && !tag.close;
    } else if (tag.name === "xf" && tag.open && inCellXfs) {
      styleFormats.push(Number(attr(tag.attrs, "numFmtId") ?? 0));
    }
  }
  return styleFormats.map((id) => {
    const code = formats.get(id);
    return code === undefined
      ? BUILTIN_DATE_FORMATS.has(id)
      : isDateFormatCode(code);
  });
};

export const extractXlsxText = (bytes: Uint8Array): string => {
  const records = new Map(listZipRecords(bytes).map((r) => [r.name, r]));
  const budget = { left: XLSX_MAX_UNPACKED_BYTES };
  const utf8 = new TextDecoder();
  const read = (name: string | undefined): string => {
    const record = name === undefined ? undefined : records.get(name);
    if (!record) return "";
    try {
      return utf8.decode(inflateZipRecord(record, budget, "too large"));
    } catch (error) {
      if (budget.left < 0) throw new XlsxTooLargeError();
      throw error;
    }
  };

  const relationships = (xml: string, base: string) =>
    [...xmlTags(xml)].flatMap((tag) => {
      const id = attr(tag.attrs, "Id");
      const target = attr(tag.attrs, "Target");
      if (tag.name !== "Relationship" || !tag.open || !id || !target) return [];
      const path = target.startsWith("/")
        ? target.slice(1)
        : posix.normalize(posix.join(base, target));
      const type = attr(tag.attrs, "Type")?.split("/").pop() ?? "";
      return [{ id, path, type }];
    });

  // why: the package root names the workbook part; xl/workbook.xml is only the usual choice
  const workbookPath =
    relationships(read("_rels/.rels"), "").find(
      (r) => r.type === "officeDocument",
    )?.path ?? "xl/workbook.xml";
  const workbookDir = posix.dirname(workbookPath);

  const sheetRefs: { name: string; relId?: string }[] = [];
  let date1904 = false;
  for (const tag of xmlTags(read(workbookPath))) {
    if (!tag.open) continue;
    if (tag.name === "sheet") {
      sheetRefs.push({
        name: attr(tag.attrs, "name") ?? "Sheet",
        relId: attr(tag.attrs, "[\\w.-]+:id"),
      });
    } else if (tag.name === "workbookPr") {
      date1904 = ["1", "true"].includes(attr(tag.attrs, "date1904") ?? "");
    }
  }

  const targetById = new Map<string, string>();
  const targetByType = new Map<string, string>();
  for (const { id, path, type } of relationships(
    read(
      posix.join(workbookDir, "_rels", `${posix.basename(workbookPath)}.rels`),
    ),
    workbookDir,
  )) {
    targetById.set(id, path);
    targetByType.set(type, path);
  }

  const sharedStrings = readSharedStrings(
    read(targetByType.get("sharedStrings")),
  );
  const dateStyles = readDateStyles(read(targetByType.get("styles")));

  const cellValue = (attrs: string, value: string, inline: string): string => {
    const type = attr(attrs, "t");
    if (type === "inlineStr") return inline;
    const raw = decodeXml(value);
    if (raw === "") return "";
    switch (type) {
      case "s":
        return sharedStrings[Number(raw)] ?? "";
      case "b":
        return raw === "1" ? "TRUE" : "FALSE";
      case "str":
      case "e":
      case "d":
        return raw;
      default:
        return dateStyles[Number(attr(attrs, "s") ?? 0)]
          ? formatSerialDate(raw, date1904)
          : raw;
    }
  };

  const sheets: string[] = [];
  let chars = 0;
  for (const { name, relId } of sheetRefs) {
    const lines: string[] = [];
    let width = 0;
    let rowNumber = 0;
    let cells: (string | undefined)[] = [];
    let next = 0;
    let cell: { attrs: string; value: string; inline: string } | undefined;
    let inInline = false;
    let inPhonetic = false;

    for (const tag of xmlTags(read(relId && targetById.get(relId)))) {
      switch (tag.name) {
        case "row":
          if (tag.open) {
            cells = [];
            next = 0;
            rowNumber = Number(attr(tag.attrs, "r")) || rowNumber + 1;
          }
          if (tag.close) {
            const row = Array.from(cells, (v) => csvCell(v ?? ""));
            while (row.length > 0 && row[row.length - 1] === "") row.pop();
            // why: empty rows are dropped, so each line carries its sheet row number
            if (row.length > 0) {
              lines.push(`${rowNumber},${row.join(",")}`);
              width = Math.max(width, row.length);
            }
            chars += row.length;
          }
          break;
        case "c":
          if (tag.open) cell = { attrs: tag.attrs, value: "", inline: "" };
          if (tag.close && cell) {
            const col = columnIndex(attr(cell.attrs, "r") ?? "") ?? next;
            if (col < MAX_COLUMNS) {
              const value = cellValue(cell.attrs, cell.value, cell.inline);
              cells[col] = value;
              // why: charged per cell, so one row of huge repeated strings stops early too
              chars += value.length + 1;
            }
            next = col + 1;
            cell = undefined;
          }
          break;
        case "v":
          if (!tag.open && cell) cell.value = tag.textBefore;
          break;
        case "is":
          inInline = tag.open && !tag.close;
          break;
        case "rPh":
          inPhonetic = tag.open && !tag.close;
          break;
        case "t":
          if (!tag.open && cell && inInline && !inPhonetic) {
            cell.inline += decodeXml(tag.textBefore);
          }
          break;
      }
      if (chars > XLSX_MAX_TEXT_CHARS) break;
    }
    if (lines.length > 0) {
      const header = [
        "Row",
        ...Array.from({ length: width }, (_, i) => columnName(i)),
      ].join(",");
      chars += header.length;
      sheets.push(`## Sheet: ${name}\n\n${header}\n${lines.join("\n")}`);
    }
    // why: stopping at the cap makes totalChars a lower bound for an oversized workbook
    if (chars > XLSX_MAX_TEXT_CHARS) break;
  }
  return sheets.join("\n\n");
};
