export function applyChanges(args: string[]) {
  if (args.length === 0 || (args.length === 1 && args[0] === "--dry-run"))
    return false;
  if (args.length === 1 && args[0] === "--apply") return true;
  throw new Error("Expected --dry-run (default) or --apply");
}
