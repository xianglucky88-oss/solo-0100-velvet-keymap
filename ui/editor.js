const MAX_BYTES = 8 * 1024 * 1024;
export async function readDraft(file) {
  if (!file || file.size > MAX_BYTES) throw new Error('请选择不超过 8 MiB 的 JSON 素材');
  const text = await file.text();
  JSON.parse(text);
  return text;
}
export function parseDraft(editor) {
  if (editor.value.length > MAX_BYTES) throw new Error('素材超出 8 MiB');
  return JSON.parse(editor.value);
}
