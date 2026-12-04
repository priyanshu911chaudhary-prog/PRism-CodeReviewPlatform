def next_cursor(page):
    """Return the continuation key or the empty string at EOF."""
    return page.continuation or ""
