import { describe, it, expect } from "vitest";
import { DEFAULT_MAX_EXTRACTED_TEXT_CHARS } from "@platypus/schemas";
import {
  extractDocumentText,
  MAX_EXTRACTION_INPUT_BYTES,
  type ExtractedText,
  type ExtractionResult,
} from "./file-extraction.ts";
import { strToU8, unzipSync, zipSync } from "fflate";
import {
  buildTestDocx,
  buildTestPdf,
  buildTestXlsx,
} from "./file-extraction.test-fixtures.ts";
import {
  XLSX_MAX_TEXT_CHARS,
  XLSX_MAX_UNPACKED_BYTES,
} from "./xlsx-extraction.ts";

const bytes = (buffer: Buffer) => new Uint8Array(buffer);

const ok = (result: ExtractionResult): ExtractedText => {
  expect(result.status).toBe("ok");
  return result as ExtractedText;
};

const cap = { maxChars: DEFAULT_MAX_EXTRACTED_TEXT_CHARS };

describe("extractDocumentText", () => {
  it("extracts text from a text-based PDF", async () => {
    const result = await extractDocumentText(
      bytes(buildTestPdf(["Quarterly revenue rose", "Costs held flat"])),
      { mediaType: "application/pdf", filename: "report.pdf" },
      cap,
    );
    expect(result.status).toBe("ok");
    expect(ok(result).text).toContain("Quarterly revenue rose");
    expect(ok(result).text).toContain("Costs held flat");
    expect(ok(result).truncated).toBe(false);
  });

  it("extracts text from a DOCX", async () => {
    const result = await extractDocumentText(
      bytes(buildTestDocx(["First paragraph.", "Second paragraph."])),
      {
        mediaType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        filename: "spec.docx",
      },
      cap,
    );
    expect(ok(result).text).toContain("First paragraph.");
    expect(ok(result).text).toContain("Second paragraph.");
  });

  it("picks the extractor from the media type when the filename has no extension", async () => {
    const result = await extractDocumentText(
      bytes(buildTestPdf(["No extension here"])),
      { mediaType: "application/pdf" },
      cap,
    );
    expect(ok(result).text).toContain("No extension here");
  });

  it("picks the extractor from the extension when the media type is generic", async () => {
    const result = await extractDocumentText(
      bytes(buildTestPdf(["Octet stream lottery"])),
      { mediaType: "application/octet-stream", filename: "report.pdf" },
      cap,
    );
    expect(ok(result).text).toContain("Octet stream lottery");
  });

  it("reports a format it cannot extract as unextractable", async () => {
    const result = await extractDocumentText(
      new Uint8Array([1, 2, 3]),
      {
        mediaType: "application/zip",
        filename: "bundle.zip",
      },
      cap,
    );
    expect(result.status).toBe("unextractable");
  });

  it("reports bytes that are not really the declared format as unextractable", async () => {
    const result = await extractDocumentText(
      new Uint8Array([1, 2, 3, 4, 5]),
      {
        mediaType: "application/pdf",
        filename: "broken.pdf",
      },
      cap,
    );
    expect(result.status).toBe("unextractable");
  });

  it("reports a PDF with no text layer (the scanned-document case) as unextractable", async () => {
    const result = await extractDocumentText(
      bytes(buildTestPdf([])),
      {
        mediaType: "application/pdf",
        filename: "scan.pdf",
      },
      cap,
    );
    expect(result.status).toBe("unextractable");
  });

  it("refuses to parse a document past the input ceiling", async () => {
    const oversized = new Uint8Array(MAX_EXTRACTION_INPUT_BYTES + 1);
    const result = await extractDocumentText(
      oversized,
      {
        mediaType: "application/pdf",
        filename: "huge.pdf",
      },
      cap,
    );
    expect(result.status).toBe("too-large");
  });

  it("truncates past the cap and reports the full length", async () => {
    const line = "word ".repeat(40).trim();
    const result = await extractDocumentText(
      bytes(buildTestPdf(Array.from({ length: 20 }, () => line))),
      { mediaType: "application/pdf", filename: "long.pdf" },
      { maxChars: 100 },
    );
    expect(ok(result).text.length).toBe(100);
    expect(ok(result).truncated).toBe(true);
    expect(ok(result).totalChars).toBeGreaterThan(100);
  });

  describe("XLSX", () => {
    const xlsx = (workbook: Parameters<typeof buildTestXlsx>[0]) =>
      extractDocumentText(
        bytes(buildTestXlsx(workbook)),
        { filename: "book.xlsx" },
        cap,
      );

    it("renders each non-empty sheet as CSV under its name", async () => {
      const { text } = ok(
        await xlsx({
          sharedStrings: ["Name", "Qty", "Note", "Bolt, M6", 'Say "hi"'],
          sheets: [
            {
              name: "Stock &amp; prices",
              rows:
                '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>' +
                '<row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2"><v>12.5</v></c><c r="C2" t="s"><v>4</v></c></row>' +
                '<row r="4"><c r="A4" t="inlineStr"><is><t>Gap</t></is></c><c r="C4" t="b"><v>1</v></c></row>' +
                '<row r="5"><c r="B5" t="str"><f>A1&amp;"!"</f><v>Name!</v></c><c r="D5" t="e"><v>#DIV/0!</v></c></row>',
            },
            { name: "Empty", rows: "" },
            {
              name: "Second",
              rows: '<row r="1"><c r="A1"><v>42</v></c></row>',
            },
          ],
        }),
      );
      expect(text).toBe(
        [
          "## Sheet: Stock & prices",
          "",
          "Row,A,B,C,D",
          "1,Name,Qty,Note",
          '2,"Bolt, M6",12.5,"Say ""hi"""',
          "4,Gap,,TRUE",
          "5,,Name!,,#DIV/0!",
          "",
          "## Sheet: Second",
          "",
          "Row,A",
          "1,42",
        ].join("\n"),
      );
    });

    it("numbers rows from the r attribute, counting on where it is missing", async () => {
      const { text } = ok(
        await xlsx({
          sheets: [
            {
              name: "Sparse",
              rows:
                '<row r="3"><c r="AA3"><v>1</v></c></row>' +
                "<row><c><v>2</v></c></row>" +
                '<row r="10"><c r="B10"><v>3</v></c></row>',
            },
          ],
        }),
      );
      const [header, ...lines] = text.split("\n").slice(2);
      expect(header).toMatch(/^Row,A,B,.*,Z,AA$/);
      expect(lines).toEqual([`3,${",".repeat(26)}1`, "4,2", "10,,3"]);
    });

    it("keeps an elapsed [h]:mm duration as a number of days, not a date", async () => {
      const { text } = ok(
        await xlsx({
          cellNumFmts: [0, 164, 46],
          customFormats: { 164: "[h]:mm" },
          sheets: [
            {
              name: "Hours",
              rows: '<row><c s="1"><v>1.5</v></c><c s="2"><v>0.75</v></c></row>',
            },
          ],
        }),
      );
      expect(text).toContain("1,1.5,0.75");
    });

    it("shows date-formatted cells as dates, not serial numbers", async () => {
      const { text } = ok(
        await xlsx({
          cellNumFmts: [0, 14, 164, 165],
          customFormats: { 164: "d/m/yyyy h:mm", 165: "0.00&quot; days&quot;" },
          sheets: [
            {
              name: "Dates",
              rows:
                '<row r="1"><c r="A1" s="1"><v>45991</v></c><c r="B1" s="2"><v>45991.5</v></c>' +
                '<c r="C1" s="2"><v>0.25</v></c><c r="D1" s="3"><v>45991</v></c><c r="E1"><v>45991</v></c></row>',
            },
          ],
        }),
      );
      expect(text).toContain(
        "2025-11-30,2025-11-30 12:00:00,06:00:00,45991,45991",
      );
    });

    it("honours the 1904 date system", async () => {
      const { text } = ok(
        await xlsx({
          date1904: true,
          cellNumFmts: [0, 14],
          sheets: [
            { name: "Mac", rows: '<row><c r="A1" s="1"><v>1</v></c></row>' },
          ],
        }),
      );
      expect(text).toContain("1904-01-02");
    });

    it("reports a workbook with no cell values as unextractable", async () => {
      const result = await xlsx({ sheets: [{ name: "Blank", rows: "" }] });
      expect(result.status).toBe("unextractable");
    });

    it("reports bytes that are not a zip as unextractable", async () => {
      const result = await extractDocumentText(
        new Uint8Array([1, 2, 3, 4, 5]),
        { filename: "broken.xlsx" },
        cap,
      );
      expect(result.status).toBe("unextractable");
    });

    it("refuses a workbook that unpacks past the limit", async () => {
      const bomb = zipSync({
        "xl/workbook.xml": new Uint8Array(XLSX_MAX_UNPACKED_BYTES + 1),
      });
      expect(bomb.length).toBeLessThan(MAX_EXTRACTION_INPUT_BYTES);
      const result = await extractDocumentText(
        bomb,
        { filename: "bomb.xlsx" },
        cap,
      );
      expect(result.status).toBe("too-large");
    });

    it("parses unclosed tags in linear time", async () => {
      const result = await xlsx({
        sheets: [
          { name: "Hostile", rows: '<row><c r="A1"><v>1'.repeat(50_000) },
        ],
      });
      expect(["ok", "unextractable"]).toContain(result.status);
    });

    it("parses a `<` followed by a long unclosed name in linear time", async () => {
      const result = await xlsx({
        sheets: [{ name: "Hostile", rows: "<" + "a".repeat(200_000) }],
      });
      expect(result.status).toBe("unextractable");
    });

    it("stops building CSV once a repeated shared string outgrows the text cap", async () => {
      const row = '<row><c t="s"><v>0</v></c></row>';
      const { totalChars, truncated } = ok(
        await xlsx({
          sharedStrings: ["x".repeat(1_000_000)],
          sheets: [{ name: "Amplified", rows: row.repeat(20) }],
        }),
      );
      expect(truncated).toBe(true);
      expect(totalChars).toBeGreaterThan(XLSX_MAX_TEXT_CHARS / 2);
      expect(totalChars).toBeLessThanOrEqual(XLSX_MAX_TEXT_CHARS);
    });

    it("reads a workbook stored where the package root says, not at xl/workbook.xml", async () => {
      const moved = Object.fromEntries(
        Object.entries(
          unzipSync(
            bytes(
              buildTestXlsx({
                sheets: [{ name: "Moved", rows: "<row><c><v>7</v></c></row>" }],
              }),
            ),
          ),
        ).map(([path, data]) => [
          path.replace(/^xl\//, "book/").replace("workbook.xml", "main.xml"),
          data,
        ]),
      );
      moved["_rels/.rels"] = strToU8(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="book/main.xml"/>' +
          "</Relationships>",
      );
      const result = await extractDocumentText(
        zipSync(moved),
        { filename: "moved.xlsx" },
        cap,
      );
      expect(ok(result).text).toBe("## Sheet: Moved\n\nRow,A\n1,7");
    });

    it("counts Excel's fictitious 1900-02-29 when dating early serials", async () => {
      const { text } = ok(
        await xlsx({
          cellNumFmts: [0, 14],
          sheets: [
            {
              name: "Early",
              rows: '<row><c s="1"><v>1</v></c><c s="1"><v>59</v></c><c s="1"><v>61</v></c></row>',
            },
          ],
        }),
      );
      expect(text).toContain("1900-01-01,1900-02-28,1900-03-01");
    });

    it("replaces an out-of-range character reference instead of failing the workbook", async () => {
      const { text } = ok(
        await xlsx({
          sharedStrings: ["&#99999999;ok"],
          sheets: [{ name: "Refs", rows: '<row><c t="s"><v>0</v></c></row>' }],
        }),
      );
      expect(text).toContain("�ok");
    });
  });

  it("collapses runs of blank lines so a sparse document stays compact", async () => {
    const result = await extractDocumentText(
      bytes(buildTestDocx(["Alpha", "", "", "", "Beta"])),
      { filename: "sparse.docx" },
      cap,
    );
    expect(ok(result).text).not.toMatch(/\n{3}/);
    expect(ok(result).text).toContain("Alpha");
    expect(ok(result).text).toContain("Beta");
  });
});
