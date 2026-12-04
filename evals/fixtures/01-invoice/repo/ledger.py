def balance(order):
    """Return settled balance in integer cents."""
    return sum(item.cents for item in order.items)
