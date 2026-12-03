import {node} from './document.js';
export function showTable(container, headers, rows) {
  const table = node('table');
  const header = table.createTHead().insertRow();
  for (const label of headers) {
    const cell = node('th', label);
    cell.scope = 'col';
    header.append(cell);
  }
  const body = table.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    for (const value of values) row.insertCell().textContent = value ?? '—';
  }
  container.replaceChildren(table);
}
