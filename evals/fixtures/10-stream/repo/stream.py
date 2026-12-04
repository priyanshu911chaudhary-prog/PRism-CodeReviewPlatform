def first_line(pool):
    with pool.lease() as stream:
        return stream.readline()
