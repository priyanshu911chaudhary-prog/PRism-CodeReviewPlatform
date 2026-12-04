def accepted(ids, allow):
    membership = set(allow)
    return [item for item in ids if item in membership]
