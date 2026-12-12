---
status: accepted
---

# An image is downscaled to a fixed cap before it reaches the model

A File part reaches the model as bytes. For an image those bytes now pass one
shared step first, used both where a stored File part is inlined and where
`fsView` (ADR-0038) sends a Sandbox file to the model for one turn. The cap is
fixed and not keyed to a Provider, model or Operator setting: a long edge of at
most 2000 px and a base64-encoded length of at most 4.5 MB. Bedrock measures its
5 MB per-image limit on the encoded length, so the byte cap is stated on the
encoded form rather than the raw bytes. The numbers follow other harnesses (pi:
2000 px / 4.5 MB base64; Codex: 2048 px; LibreChat: 2000 px). Vector images are
left alone: they have no fixed pixel size, and SVG is the one image type that can
be routed as text instead of bytes.

An image within both limits is sent byte-for-byte unchanged, with no decode or
re-encode. An image over either limit is scaled with its aspect ratio kept,
never enlarged, and with its EXIF orientation applied. A PNG stays PNG when the
resized result fits the byte cap, which keeps transparency; otherwise, and for
every other format, it is encoded as JPEG, lowering quality before dimensions
until it fits. An image that cannot be brought under the cap is refused, as is
an animated image over the cap: flattening it to one frame would silently drop
content. Refusals reach the User through the existing File part refusal
(ADR-0051): a fresh attachment is checked before its message persists, so a
refused image cannot become a message that fails every later turn, while a
history image is refused when its turn is assembled. An undecodable image is
still sent unchanged, as before.

The stored original is never touched. A reduced variant is written beside it in
the same Chat prefix on first use and read back as a cache on later turns, so a
long Chat does not re-encode the same photo every message. Deleting the Chat
prefix deletes the variant with the original. `fsView` has no stored original —
ADR-0038 keeps Sandbox content out of backend storage — so it reduces in memory
each turn and caches nothing.

## Considered options

- **Key the cap to the Provider or model** — rejected. Capabilities are declared
  per model for file types, not for size, and the same agent changes model
  between turns. One fixed cap is predictable and always safely under vendor
  limits.
- **Resize at upload and replace the original** — rejected. The User keeps what
  they attached, byte-for-byte, to view and download; only what the model sees
  changes.
- **Flatten an animated GIF** — rejected. It sends a different image than the one
  attached with no visible loss to the User.
- **Re-encode every image, cache or not** — rejected. A within-limit image costs
  nothing today, and re-encoding every attachment every turn would add latency
  and change bytes for no reason.

## Amendment — history images and undecodable pixels go unchanged

Two refusals above are narrowed before release:

- **A history image is not refused.** Only a fresh attachment is checked before
  its message persists, so an over-cap animated image found in history can only
  predate that check. Refusing it would fail every later turn of a Chat that
  worked before the upgrade, which is the outcome this ADR checks fresh
  attachments to prevent. It is sent unchanged, as it was then. `fsView` still
  refuses one, as a tool error the model sees.
- **"Undecodable" covers pixels, not only the header.** An image whose header
  reads but whose pixels fail to decode during resizing is sent unchanged, like
  one whose header does not read.

A PNG that falls back to JPEG has its transparency flattened onto white, since
JPEG has no alpha channel.
