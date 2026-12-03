export function bindAudio(audio, bytes) {
  const old=audio.src;
  audio.src=URL.createObjectURL(new Blob([bytes],{type:'audio/wav'}));
  if (old.startsWith('blob:')) URL.revokeObjectURL(old);
}
