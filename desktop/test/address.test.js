const test = require("node:test");
const assert = require("node:assert");
const { parseAddress, sameOrigin, opensOutside } = require("../src/address");

test("addresses become origins", () => {
  assert.equal(parseAddress(" modai.example.com/documents "), "https://modai.example.com");
  assert.equal(parseAddress("https://a.vercel.app/x?y"), "https://a.vercel.app");
  assert.equal(parseAddress("localhost:3000"), "http://localhost:3000");
  assert.equal(parseAddress("192.168.1.20"), "http://192.168.1.20");
});
test("unsafe or broken addresses are refused", () => {
  for (const bad of ["", "http://modai.example.com", "file:///etc/passwd", "javascript://x", "not a url", "http://10.evil.com"]) assert.throws(() => parseAddress(bad), undefined, bad);
});
test("origins and outside links", () => {
  assert.ok(sameOrigin("https://a.com/x", "https://a.com"));
  assert.ok(!sameOrigin("https://a.com.evil.com", "https://a.com") && !sameOrigin("x", undefined));
  assert.ok(opensOutside("mailto:a@b.c") && !opensOutside("file:///x") && !opensOutside("smb://x"));
});
