// Shared by the browser workspace and the Node test suite. No DOM or runtime dependencies.
(() => {
  'use strict';

  // PostgreSQL lexical boundaries, not a SQL parser or a permission check. Offsets are
  // UTF-16 indexes, just like selectionStart/selectionEnd in a textarea. Regular
  // strings assume standard_conforming_strings=on; E'...' supports backslash escapes.
  function blockEnd(sql, start) {
    let i = start + 2, depth = 1;
    while (i < sql.length) {
      if (sql.startsWith('/*', i)) { depth++; i += 2; }
      else if (sql.startsWith('*/', i)) {
        i += 2;
        if (--depth === 0) return i;
      } else i++;
    }
    return -1;
  }

  function* tokens(sql) {
    const word = /[a-zA-Z_\u0080-\uffff][a-zA-Z_0-9$\u0080-\uffff]*/y;
    const dollar = /\$(?:[a-zA-Z_\u0080-\uffff][a-zA-Z_0-9\u0080-\uffff]*)?\$/y;
    const space = /[ \t\f\v\r\n]+/y;
    let i = 0, escaped = false, newline = false;
    while (i < sql.length) {
      const start = i, ch = sql[i];
      let type = 'punct';
      space.lastIndex = dollar.lastIndex = word.lastIndex = i;
      if (space.test(sql)) {
        type = 'space'; i = space.lastIndex;
        if (/[\r\n]/.test(sql.slice(start, i))) newline = true;
      } else if (sql.startsWith('--', i)) {
        type = 'line'; i += 2;
        while (i < sql.length && !/[\r\n]/.test(sql[i])) i++;
      } else if (sql.startsWith('/*', i)) {
        type = 'block'; i = blockEnd(sql, i);
        if (i < 0) i = sql.length;
      } else if (ch === "'" || ch === '"' || ((ch === 'E' || ch === 'e') && sql[i+1] === "'")) {
        const quote = ch === '"' ? '"' : "'";
        const prefix = ch !== quote;
        // PostgreSQL continues an escape literal across a newline followed by '...'.
        escaped = prefix || (escaped && newline && quote === "'");
        type = quote === '"' ? 'identifier' : 'string';
        i += prefix ? 2 : 1;
        while (i < sql.length) {
          if (escaped && sql[i] === '\\' && i + 1 < sql.length) i += 2;
          else if (sql[i] !== quote) i++;
          else if (sql[i+1] === quote) i += 2;
          else { i++; break; }
        }
      } else if (ch === '$' && dollar.test(sql)) {
        const delimiter = sql.slice(i, dollar.lastIndex);
        const end = sql.indexOf(delimiter, dollar.lastIndex);
        i = end < 0 ? sql.length : end + delimiter.length;
        type = 'dollar';
      } else if (word.test(sql)) {
        type = 'word'; i = word.lastIndex;
      } else i++;
      if (type !== 'space' && type !== 'line') {
        newline = false;
        if (type !== 'string') escaped = false;
      }
      yield {type, text: sql.slice(start, i), start, end: i};
    }
  }

  function splitSQL(source) {
    const result = [];
    let start = -1, end = 0, hasCode = false;
    function finish() {
      if (hasCode) result.push({text: source.slice(start, end), start, end});
      start = -1; hasCode = false;
    }
    for (const t of tokens(source)) {
      if (t.type === 'space') continue;
      if (t.text === ';') { finish(); continue; }
      if (start === -1) start = t.start;
      end = t.end;
      if (t.type !== 'line' && t.type !== 'block') hasCode = true;
    }
    finish();
    return result;
  }

  function sqlAt(source, selectionStart = 0, selectionEnd = selectionStart) {
    const clamp = index => Math.max(0, Math.min(source.length, index));
    const start = clamp(Math.min(selectionStart, selectionEnd));
    const end = clamp(Math.max(selectionStart, selectionEnd));
    if (start !== end) return source.slice(start, end).trim();
    let previous;
    for (const statement of splitSQL(source)) {
      if (start < statement.start && previous && /^\s*;$/.test(source.slice(previous.end, start))) {
        return previous.text; // caret immediately after its terminating semicolon
      }
      if (start <= statement.end) return statement.text;
      previous = statement;
    }
    return previous?.text || '';
  }

  const clauses = new Set(('FROM WHERE GROUP ORDER HAVING LIMIT OFFSET FETCH RETURNING UNION ' +
    'INTERSECT EXCEPT WINDOW VALUES SET LEFT RIGHT FULL CROSS INNER NATURAL JOIN').split(' '));
  const keywords = new Set([...clauses, ...('SELECT DISTINCT AS ON BY AND OR NOT IN IS NULL BETWEEN LIKE ' +
    'ILIKE ASC DESC OUTER ALL WITH RECURSIVE INSERT INTO DELETE UPDATE USING OVER PARTITION ' +
    'CASE WHEN THEN ELSE END TRUE FALSE EXISTS NULLS FIRST LAST').split(' ')]);
  const joinWords = new Set(['LEFT','RIGHT','FULL','CROSS','INNER','NATURAL','OUTER']);

  // Conservative whitespace formatter: keep comments, operators and opaque tokens
  // intact. Never flatten a line comment or PostgreSQL's newline-joined literals.
  function transformSQL(source, mode) {
    if (mode !== 'format' && mode !== 'compact') throw new Error('Mode format SQL tidak dikenal.');
    const format = mode === 'format', output = [];
    let previous, gap = '', depth = 0, prevWord = '', inCondition = false, between = false;
    for (const t of tokens(source)) {
      if (t.type === 'space') { gap = t.text; continue; }
      const upper = t.type === 'word' && /^[A-Za-z]+$/.test(t.text) && previous?.text !== '.' && previous?.text !== ':'
        ? t.text.toUpperCase() : '';
      const keyword = keywords.has(upper) ? upper : '';
      const startsClause = clauses.has(keyword) && !(keyword === 'FROM' && prevWord === 'DISTINCT') &&
        !(keyword === 'JOIN' && joinWords.has(prevWord)) &&
        !(prevWord === 'NATURAL' && joinWords.has(keyword));
      // A selection can begin or end mid-statement. Its outer whitespace may
      // separate tokens or end a preceding comment, so leave it byte-for-byte.
      let separator = previous && gap ? ' ' : gap;
      if (previous?.type === 'line' ||
          (previous?.type === 'string' && t.type === 'string' && /[\r\n]/.test(gap))) {
        separator = '\n';
      } else if (format && previous) {
        if (previous.text === ';') separator = '\n';
        else if (previous.text === ',' && t.text !== ')') separator = ' ';
        else if (depth === 0 && gap) {
          if (startsClause) separator = '\n';
          else if (inCondition && !between && (keyword === 'AND' || keyword === 'OR')) separator = '\n  ';
        }
      }
      if (t.text === '(') depth++;
      if (t.text === ')') depth = Math.max(0, depth - 1);
      if (t.text === ';' || (!depth && startsClause)) inCondition = between = false;
      if (!depth && (keyword === 'WHERE' || keyword === 'ON' || keyword === 'HAVING')) inCondition = true;
      if (!depth && (keyword === 'BETWEEN' || keyword === 'AND')) between = keyword === 'BETWEEN';
      output.push(separator, format && keyword ? keyword : t.text);
      gap = ''; previous = t; prevWord = keyword;
    }
    return output.join('') + gap;
  }

  function toggleSQLComment(text, kind = 'line') {
    if (kind === 'block') {
      const body = text.trim();
      if (body.startsWith('/*') && blockEnd(body, 0) === body.length) {
        const offset = text.indexOf(body);
        return text.slice(0, offset) + body.slice(2, -2).replace(/^ | $/g, '') +
          text.slice(offset + body.length);
      }
      // Inside a block even delimiters embedded in a string count as nesting.
      const wrapped = '/* ' + text + ' */';
      if (blockEnd(wrapped, 0) !== wrapped.length) {
        throw new Error('Pasangan /* dan */ tidak seimbang. Gunakan komentar baris.');
      }
      return wrapped;
    }
    if (kind !== 'line') throw new Error('Jenis komentar SQL tidak dikenal.');
    const lines = text.split(/(\r\n|\r|\n)/);
    const targets = [];
    for (let i = 0; i < lines.length; i += 2) if (/\S/.test(lines[i])) targets.push(i);
    if (!targets.length) targets.push(0);
    const remove = targets.every(i => /^[ \t]*--/.test(lines[i]));
    for (const i of targets) lines[i] = remove
      ? lines[i].replace(/^([ \t]*)-- ?/, '$1')
      : lines[i].replace(/^[ \t]*/, '$&-- ');
    return lines.join('');
  }

  function parseTSV(text) {
    const rows = [];
    let row = [], i = 0;
    if (!text.length) return rows;
    for (;;) {
      let field = '';
      if (text[i] === '"') {
        i++;
        for (;;) {
          const quote = text.indexOf('"', i);
          if (quote < 0) throw new Error('Tanda kutip data tempel belum ditutup.');
          field += text.slice(i, quote);
          i = quote + 1;
          if (text[i] !== '"') break;
          field += '"'; i++;
        }
        if (i < text.length && !/[\t\r\n]/.test(text[i])) {
          throw new Error('Ada teks setelah tanda kutip penutup data tempel.');
        }
      } else {
        const start = i;
        while (i < text.length && !/[\t\r\n]/.test(text[i])) i++;
        field = text.slice(start, i);
      }
      row.push(field);
      if (text[i] === '\t') { i++; continue; }
      rows.push(row);
      if (i >= text.length) break;
      i += text.startsWith('\r\n', i) ? 2 : 1;
      if (i >= text.length) break;
      row = [];
    }
    return rows;
  }

  const stringify = value => value == null ? '' :
    typeof value === 'object' ? JSON.stringify(value) : String(value);
  const quote = text => '"' + text.replace(/"/g, '""') + '"';
  function encodeTSV(rows) {
    return rows.map(row => row.map(value => {
      const text = stringify(value);
      return /["\t\r\n]/.test(text) || (!text && row.length === 1) ? quote(text) : text;
    }).join('\t')).join('\n');
  }

  function csvField(value) {
    let text = stringify(value);
    // Spreadsheet formula escaping applies to headers as well as data. Leave
    // ordinary negative numbers numeric, but never allow a trailing expression.
    if (/^[\t\r\n]|^[\s\u0000-\u001f\u200b]*[=+@\-＝＋＠－]/u.test(text) &&
        !/^-(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?$/.test(text)) text = "'" + text;
    return /["\r\n,;\t]/.test(text) ? quote(text) : text;
  }

  function exportCSV(columns, rows) {
    return [columns, ...rows].map(row => row.map(csvField).join(',')).join('\r\n');
  }

  const utils = Object.freeze({
    splitSQL, sqlAt, transformSQL, toggleSQLComment, parseTSV, encodeTSV, exportCSV
  });
  globalThis.NusaWorkspaceUtils = utils;
  if (typeof module !== 'undefined' && module.exports) module.exports = utils;
})();
