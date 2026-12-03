// Legacy boards kept all checklist rows after the prose.
export function noteText(card) {
  if (card.kind === 'inline' || !card.items.length) return card.body;
  const rows = card.items.map(item => (item.done ? '☑ ' : '☐ ') + item.text);
  return (card.body ? [card.body, ...rows] : rows).join('\n');
}

export const taskLine = /^[☐☑] /mu;

export function validNoteText(text) {
  const prose = [];
  let tasks = 0;
  for (const line of text.split('\n')) {
    if (taskLine.test(line)) {
      if (++tasks > 100 || line.length - 2 > 1000) return false;
    } else prose.push(line);
  }
  return prose.join('\n').length <= 20000;
}

export function checklistEdit(text, start, end, key) {
  const lineStart = text.slice(0, start).lastIndexOf('\n') + 1;
  const lineEnd = text.indexOf('\n', start);
  const line = text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd);
  if (key === 'Checklist') {
    if (start !== end) {
      const selectionEnd = text[end - 1] === '\n' ? end - 1 : end;
      const selected = text.slice(lineStart, selectionEnd);
      return { start: lineStart, end: selectionEnd, value: selected.replace(/^(?![☐☑] )/gmu, '☐ ') };
    }
    if (start === lineStart) {
      return taskLine.test(line)
        ? { start, end, value: '☐ \n', caret: start + 2 }
        : { start, end, value: '☐ ' };
    }
    return { start, end, value: '\n☐ ' + (start < lineStart + line.length ? '\n' : ''), caret: start + 3 };
  }
  if (!taskLine.test(line) || start !== end || start < lineStart + 2) return null;
  if ((key === 'Enter' || key === 'Backspace') && line.length === 2) {
    return { start: lineStart, end: start, value: '' };
  }
  return key === 'Enter' ? { start, end, value: '\n☐ ' } : null;
}
