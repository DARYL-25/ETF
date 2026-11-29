/**
 * Turns a model's markdown into the plain text the answer box shows. Models are told not to use markdown, but
 * open-weight ones still write tables and bold. Tables are dropped (the ranked list sits beside the answer),
 * emphasis and heading marks are removed, and list markers become a simple dash.
 */
export function plainText(text: string): string {
  return text
    .split("\n")
    .filter((line) => !/^\s*\|/.test(line) && !/^\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*$/.test(line))
    .map((line) => line
      .replace(/^\s{0,3}#{1,6}\s+/, "")
      .replace(/^\s*[*+]\s+/, "- ")
      .replace(/\*\*(.+?)\*\*/g, "$1")
      .replace(/__(.+?)__/g, "$1")
      .replace(/(^|[\s(])\*(\S[^*]*?)\*(?=[\s).,;:!?]|$)/g, "$1$2")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\\([*_`|#>-])/g, "$1"))
    .join("\n")
    .replace(/<\/?think>/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
