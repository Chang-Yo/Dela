export function tokenize(text: string): string[] {
  const tokens: string[] = [];
  for (const [run] of text.normalize('NFC').matchAll(/[A-Za-z0-9]+|\p{Script=Han}+/gu)) {
    if (/^\p{Script=Han}/u.test(run)) {
      const chars = [...run];
      for (const char of chars) tokens.push(char);
      for (let i = 1; i < chars.length; i++) tokens.push(chars[i - 1]! + chars[i]!);
      continue;
    }
    const words = /[A-Z]/.test(run) ? run.replace(/([a-zA-Z])(?=\d)/g, '$1 ') : run;
    for (const token of words.split(/ |(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/)) {
      tokens.push(token.toLowerCase());
    }
  }
  return tokens;
}
