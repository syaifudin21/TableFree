'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const utils = require('../workspace-utils.js');
const {splitSQL, sqlAt, transformSQL, toggleSQLComment, parseTSV, encodeTSV, exportCSV} = utils;
const statements = sql => splitSQL(sql).map(s => s.text);

test('the same frozen, dependency-free API works as a plain browser script and CommonJS module', () => {
  const context = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../workspace-utils.js'), 'utf8'), context);
  assert.deepEqual(Object.keys(context), ['NusaWorkspaceUtils']);
  assert.deepEqual(Object.keys(context.NusaWorkspaceUtils), Object.keys(utils));
  assert.ok(Object.isFrozen(context.NusaWorkspaceUtils));
  assert.ok(Object.isFrozen(utils));
  assert.equal(context.NusaWorkspaceUtils.sqlAt('select 1; select 2', 15), 'select 2');
});

test('splitSQL returns UTF-16 offsets, ignores empty statements and keeps attached comments', () => {
  const source = " ; /* only ; */ ; \tselect '🍊;''bar' ; -- query 2;\r\n select \"a;\"\"b\"; ; -- done; ";
  const parts = splitSQL(source);
  assert.deepEqual(parts.map(s => s.text), ["select '🍊;''bar'", '-- query 2;\r\n select "a;""b"']);
  for (const part of parts) {
    assert.equal(part.start, source.indexOf(part.text));
    assert.equal(source.slice(part.start, part.end), part.text);
  }
  assert.deepEqual(splitSQL(';;;-- test\n;; /* /* deep */ ; */ ;'), []);
});

test('splitSQL protects PostgreSQL dollar quotes, nested comments, identifier dollars and parameters', () => {
  const sql = [
    "DO $my_1$ BEGIN RAISE NOTICE 'a;'; /* */ PERFORM $$;$$; END; $my_1$",
    'select /* outer; /* nested; /* deeper; */ */ ; */ $1, name$tag$, $2',
    'select $$ -- $$, $É$x;$é$;$É$',
    "select U&'d\\0061t;\\+000061', B'0101', X'1af'"
  ];
  assert.deepEqual(statements(sql.join(';\n') + ';'), sql);
});

test('splitSQL handles doubled quotes, E escapes, continuations, and standard backslashes', () => {
  const sql = [
    "select 'path\\'",
    "select E'escaped\\';semi', e'\\\\'",
    "select E'first'\n'continued\\';semicolon'",
    "select 'ab'';c', \"a\"\";b\""
  ];
  assert.deepEqual(statements(sql.join(';')), sql);
});

test('unclosed opaque constructs never expose subsequent text as separate SQL statements', () => {
  for (const fragment of ["'abc", '"abc', "E'\\'", '/* test', '$a$body', '$$']) {
    const source = 'SELECT ' + fragment + '; SELECT 2; SELECT 3';
    assert.deepEqual(statements(source), [source]);
  }
});

test('sqlAt respects the exact selection, current statement, and semicolon boundary', () => {
  const source = "  select 1;  select 'x;y';  ";
  assert.equal(sqlAt(source, 0), 'select 1');
  assert.equal(sqlAt(source, 10), 'select 1');
  assert.equal(sqlAt(source, 11), 'select 1');
  assert.equal(sqlAt(source, source.indexOf(';y')), "select 'x;y'");
  assert.equal(sqlAt(source, source.length), "select 'x;y'");
  assert.equal(sqlAt(source, 1, 9), 'select');
  assert.equal(sqlAt(source, 9, 1), 'select');
  assert.equal(sqlAt(source, 11, 13), '');
  assert.equal(sqlAt('-- only comment;', 4), '');
});

test('format lays out clauses and statement boundaries without reflowing quoted or nested content', () => {
  const query = 'select  a,b, (select max(id) from t) as "from", \'where  ;\' from foo left join bar on foo.id=bar.id ' +
    'where a is distinct from b and c=true order by 1 limit 50;select 2;';
  const formatted = 'SELECT a, b, (SELECT max(id) FROM t) AS "from", \'where  ;\'\nFROM foo\nLEFT JOIN bar ON foo.id=bar.id' +
    '\nWHERE a IS DISTINCT FROM b\n  AND c=TRUE\nORDER BY 1\nLIMIT 50;\nSELECT 2;';
  assert.equal(transformSQL(query, 'format'), formatted);
  assert.equal(transformSQL(formatted, 'format'), formatted);
});

test('format and compact preserve opaque contents, line comments and newline-joined string semantics', () => {
  const query = " select   'Hello  '\n'world',  $t$ select  ;\n -- a $t$, /* outer  /*inner*/ */ x::text -- here;\r\n  from   foo  ; ";
  const compact = " select 'Hello  '\n'world', $t$ select  ;\n -- a $t$, /* outer  /*inner*/ */ x::text -- here;\nfrom foo ; ";
  assert.equal(transformSQL(query, 'compact'), compact);
  assert.equal(transformSQL(compact, 'compact'), compact);
  for (const mode of ['format', 'compact']) {
    const output = transformSQL(query, mode);
    for (const body of ["'Hello  '\n'world'", '$t$ select  ;\n -- a $t$', '/* outer  /*inner*/ */', 'x::text -- here;\n']) {
      assert.ok(output.includes(body), body);
    }
    assert.equal(statements(output).length, 1);
    assert.equal(transformSQL("select 'unfinished   ", mode).endsWith('   '), true);
  }
  assert.throws(() => transformSQL(query, 'invalid'), /Mode format/);
});

test('formatting a selection keeps boundary whitespace, Unicode identifiers and BETWEEN together', () => {
  assert.equal(transformSQL(' from ', 'format'), ' FROM ');
  assert.equal(transformSQL('\r\n a    =  b\n', 'compact'), '\r\n a = b\n');
  assert.equal(transformSQL('select ſelect, ın from t where x between 1 and 3 and z=2', 'format'),
    'SELECT ſelect, ın\nFROM t\nWHERE x BETWEEN 1 AND 3\n  AND z=2');
});

test('line comment toggling preserves mixed comments, blank lines, indentation, and line endings', () => {
  const source = '  SELECT 1\r\n\t-- already\r\n\r\n  FROM t\n';
  const commented = '  -- SELECT 1\r\n\t-- -- already\r\n\r\n  -- FROM t\n';
  assert.equal(toggleSQLComment(source, 'line'), commented);
  assert.equal(toggleSQLComment(commented, 'line'), source);
  assert.equal(toggleSQLComment('--foo\n  -- bar', 'line'), 'foo\n  bar');
  assert.equal(toggleSQLComment(toggleSQLComment('', 'line'), 'line'), '');
});

test('block comment toggling respects nesting and rejects an accidental early terminator', () => {
  for (const source of ['select 1', ' \tselect /*test*/ 1\n', '/* one */ /* two */']) {
    const commented = toggleSQLComment(source, 'block');
    assert.equal(commented, '/* ' + source + ' */');
    assert.equal(toggleSQLComment(commented, 'block'), source);
  }
  assert.equal(toggleSQLComment('  /* hello */\n', 'block'), '  hello\n');
  assert.throws(() => toggleSQLComment("select '*/', 2", 'block'), /tidak seimbang/);
  assert.throws(() => toggleSQLComment("select '/*'", 'block'), /tidak seimbang/);
});

test('TSV round-trip handles quotes, tabs, embedded CRLF, standalone empty fields, and Unicode', () => {
  const rows = [['a\tb','a\r\nb','c"d', '🍈'], [''], ['\r', '', '  ', ''], ['"quoted"'], ['']];
  assert.deepEqual(parseTSV(encodeTSV(rows)), rows);
  assert.deepEqual(parseTSV('a\tb\r\n1\t"two\nlines"\r\n'), [['a','b'], ['1','two\nlines']]);
  assert.deepEqual(parseTSV('\t\r\n\n3\t'), [['',''], [''], ['3','']]);
  assert.deepEqual(parseTSV('x"y\t"a""b"'), [['x"y','a"b']]);
  assert.deepEqual(parseTSV(''), []);
  assert.deepEqual(parseTSV(encodeTSV([[null, undefined, 0, false, {foo:'bar'}]])), [['', '', '0', 'false', '{"foo":"bar"}']]);
  assert.throws(() => parseTSV('"unterminated\tx'), /belum ditutup/);
  assert.throws(() => parseTSV('"field"extra'), /setelah/);
});

test('CSV uses CRLF, escapes fields and neutralizes spreadsheet formulas in data and headers', () => {
  const columns = ['=header', 'name', 'note'];
  const rows = [[-2, 'Alice, "B"', 'line1\nline2'], ['+2+3', '@SUM(A1)', ' =1+1'],
    [null, '-3.45e-3', '-1+2'], ['＝SUM(1)', 'a;b', '\tcmd']];
  assert.equal(exportCSV(columns, rows),
    "'=header,name,note\r\n" +
    '-2,"Alice, ""B""","line1\nline2"\r\n' +
    "'+2+3,'@SUM(A1),' =1+1\r\n" +
    ",-3.45e-3,'-1+2\r\n" +
    "'＝SUM(1),\"a;b\",\"'\tcmd\"");
  assert.equal(exportCSV(['a', 'b'], []), 'a,b');
});
