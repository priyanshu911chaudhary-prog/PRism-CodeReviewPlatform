export function safeGitHubLink(value: string | null | undefined) {
  const url = value ? URL.parse(value) : null;
  if (url?.origin !== "https://github.com" || url.username || url.password)
    return null;
  return url.href;
}
