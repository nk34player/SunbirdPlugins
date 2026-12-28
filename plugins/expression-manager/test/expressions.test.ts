import { test } from "node:test";
import assert from "node:assert/strict";
import { base64, emojiName, emojiRef, expressionsIn, imageUrl, multipart } from "../src/expressions.ts";

test("finds custom emojis once each, and stickers", () => {
  const found = expressionsIn("hi <:wave:123456789012345678> <a:dance:223456789012345678> <:wave:123456789012345678>", [
    { id: "9", name: "cat", format_type: 4 },
  ]);
  assert.deepEqual(found.map((e) => [e.kind, e.name, e.animated]), [
    ["emoji", "wave", false],
    ["emoji", "dance", true],
    ["sticker", "cat", true],
  ]);
});

test("image URLs, and none for Lottie stickers", () => {
  assert.equal(imageUrl({ kind: "emoji", id: "1", name: "x", animated: true }), "https://cdn.discordapp.com/emojis/1.gif?size=128&quality=lossless");
  assert.equal(imageUrl({ kind: "sticker", id: "2", name: "x", animated: false, format: 1 }), "https://media.discordapp.net/stickers/2.png");
  assert.equal(imageUrl({ kind: "sticker", id: "3", name: "x", animated: false, format: 3 }), null);
});

test("emoji references and names", () => {
  assert.deepEqual(emojiRef("<a:dance:223456789012345678>"), { id: "223456789012345678", name: "dance" });
  assert.deepEqual(emojiRef("123456789012345678"), { id: "123456789012345678" });
  assert.deepEqual(emojiRef(":wave:"), { name: "wave" });
  assert.equal(emojiName("a-b c"), "a_b_c");
  assert.equal(emojiName("x"), "x_");
});

test("base64 matches Node's", () => {
  for (const s of ["", "f", "fo", "foo", "foob", "fooba", "foobar"]) {
    const bytes = new TextEncoder().encode(s);
    assert.equal(base64(bytes), Buffer.from(bytes).toString("base64"));
  }
});

test("multipart body layout", () => {
  const body = new TextDecoder().decode(multipart("B", { name: "n" }, { field: "file", name: "f.png", type: "image/png", data: new Uint8Array([65]) }));
  assert.equal(
    body,
    '--B\r\nContent-Disposition: form-data; name="name"\r\n\r\nn\r\n--B\r\nContent-Disposition: form-data; name="file"; filename="f.png"\r\nContent-Type: image/png\r\n\r\nA\r\n--B--\r\n',
  );
});
