export default function TrustSection() {
  return (
    <section className="mx-auto grid max-w-5xl gap-8 px-6 py-16 md:grid-cols-3">
      <div>
        <h3 className="mb-3 text-lg font-semibold">
          You choose what to change
        </h3>
        <p className="text-muted-foreground">
          PRism posts review feedback. Applying changes stays with your team.
        </p>
      </div>
      <div>
        <h3 className="mb-3 text-lg font-semibold">
          Check suggestions before merging
        </h3>
        <p className="text-muted-foreground">
          AI feedback can be wrong. Run your own tests and review each
          suggestion.
        </p>
      </div>
      <div>
        <h3 className="mb-3 text-lg font-semibold">Revision checks</h3>
        <p className="text-muted-foreground">
          If the pull request head has changed at the final check, PRism skips
          the outdated review.
        </p>
      </div>
    </section>
  );
}
