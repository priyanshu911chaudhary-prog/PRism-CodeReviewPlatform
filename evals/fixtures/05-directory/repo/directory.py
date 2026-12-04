def active(entries, workspace):
    return [e for e in entries if e.workspace == workspace and e.active]
