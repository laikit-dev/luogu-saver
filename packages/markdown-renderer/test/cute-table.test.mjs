import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderMarkdown } from '../dist/index.js';

test('renders the right-hand rowspan in the cute table from issue #96', async () => {
    const html = await renderMarkdown(
        ['::cute-table{tuack}', '|1|2|', '|:-:|:-:|', '|1|2|', '|3|^|'].join('\n')
    );

    assert.match(html, /<table class="cute-table">/);
    assert.match(html, /<td\b(?=[^>]*\browspan="2")[^>]*>2<\/td>/);
    assert.match(html, /<tr>\s*<td align="center">3<\/td>\s*<\/tr>/);
});

test('renders ::cute-table{three} as a three-line table both top-level and nested', async () => {
    const html = await renderMarkdown(
        [
            '::cute-table{three}',
            '',
            '| Col A | Col B |',
            '| :--- | ---: |',
            '| 1 | 2 |',
            '',
            ':::info[Nested]{open}',
            '::cute-table{three}',
            '',
            '| X | Y |',
            '| :-: | :-: |',
            '| a | b |',
            ':::',
            ''
        ].join('\n')
    );

    assert.doesNotMatch(html, /:cute-table/);
    const threeTables = html.match(/<table class="cute-table cute-table-three">/g) || [];
    assert.equal(threeTables.length, 2);
});

test('preserves footnote anchors and Chinese sr-only label without heading anchor', async () => {
    const html = await renderMarkdown(['正文引用[^1]。', '', '[^1]: 脚注说明内容。'].join('\n'));

    assert.match(html, /<section\b[^>]*class="footnotes"/);
    assert.match(html, /<h2\b(?=[^>]*id="footnote-label")(?=[^>]*class="sr-only")[^>]*>脚注<\/h2>/);
    assert.doesNotMatch(html, /class="heading-anchor"[^>]*>.*脚注/);
    assert.match(html, /<a\b(?=[^>]*href="#user-content-fn-1")(?=[^>]*id="user-content-fnref-1")/);
    assert.match(html, /<li\b[^>]*id="user-content-fn-1"/);
    assert.match(html, /<a\b(?=[^>]*href="#user-content-fnref-1")/);
});

test('strips leading UTF-8 BOM so table cell merges stay aligned', async () => {
    const html = await renderMarkdown(
        '\uFEFF::cute-table{tuack}\n\n| A | B |\n| :-: | :-: |\n| 1 | 2 |\n| ^ | < |'
    );

    assert.match(html, /<td\b(?=[^>]*rowspan="2")(?=[^>]*colspan="2")/);
});
