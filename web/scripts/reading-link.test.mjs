import { test } from "node:test";
import assert from "node:assert/strict";
import { readingLink } from "../lib/reading-link.js";

test("web PDF: replace the initial page, preserve query and viewer options",()=>{
  const base="https://example.org/Book.PDF?download=0&name=a%20b%2Bc";
  assert.equal(readingLink(base,"第 7 页"),base+"#page=7");
  assert.equal(readingLink(base+"#page=2&zoom=125","第 7 页"),base+"#page=7&zoom=125");
  assert.equal(readingLink(base+"#zoom=125&page=2","9"),base+"#page=9&zoom=125");
  assert.equal(readingLink(base+"#page=9","  第02页 "),base+"#page=2");
});

test("web PDF: do not guess from chapters, rewrite anchors on ordinary pages, or alter local paths",()=>{
  const link="https://example.org/book.pdf#page=4";
  for(const loc of ["","第 0 页","-2","第 3 章 5 节","p.12–13","1e5"])assert.equal(readingLink(link,loc),link);
  for(const url of ["file:///a.pdf","https://example.org/article#page=3","https://example.org/a?q=b.pdf#s1","https://example.feishu.cn/docx/abc#part2",""])
    assert.equal(readingLink(url,"第 7 页"),url);
});
