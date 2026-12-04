def commit_archive(job):
    """Commit the archive and return a mapping."""
    job.commit()
    return {"digest": job.digest}
