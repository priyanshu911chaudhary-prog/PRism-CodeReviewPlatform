export function PRPanel() {
  return (
    <article className="mx-auto max-w-3xl rounded-xl border p-8 text-left shadow-sm">
      <p className="text-xs text-muted-foreground">
        Example review · acme/web-app #142
      </p>
      <h3 className="my-3 font-semibold">
        Handle a missing session before reading the user ID
      </h3>
      <p>
        In <code>src/api/profile.ts</code>, an expired session returns null.
        Check for it before accessing <code>session.user</code> and return a 401
        response.
      </p>
    </article>
  );
}
