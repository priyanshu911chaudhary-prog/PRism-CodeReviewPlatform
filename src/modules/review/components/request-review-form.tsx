"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { requestReview, reviewRequestOptions } from "../actions/request-review";

const errors = {
  invalid: "Choose a connected repository and enter a valid PR number.",
  disabled: "Review requests are disabled in this environment.",
  missing: "That repository is no longer connected.",
  "not-found": "GitHub could not find that pull request in this repository.",
  "github-error":
    "Could not check GitHub. Verify your GitHub connection and try again.",
  closed: "Choose an open pull request.",
  "author-only":
    "Only the pull request author can request a private pre-review.",
  quota: "This repository has reached its review quota.",
};

export function RequestReviewForm() {
  const [repositoryId, setRepository] = useState("");
  const [prNumber, setPrNumber] = useState("");
  const [privateReview, setPrivateReview] = useState(false);
  const queryClient = useQueryClient();
  const options = useQuery({
    queryKey: ["review-request-options"],
    queryFn: reviewRequestOptions,
  });
  const request = useMutation({
    mutationFn: requestReview,
    onSuccess: (result) => {
      if (result.status === "queued" || result.status === "existing")
        void queryClient.invalidateQueries({ queryKey: ["reviews"] });
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    request.mutate({ repositoryId, prNumber: Number(prNumber), privateReview });
  }

  return (
    <section
      className="rounded-lg border p-4"
      aria-labelledby="on-demand-title"
    >
      <h2 className="font-semibold" id="on-demand-title">
        Request a review
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Review the latest commit of an open pull request, including drafts.
      </p>
      {options.isPending && (
        <p className="mt-2 text-sm" role="status">
          Loading repositories…
        </p>
      )}
      {options.isError && (
        <Button
          className="mt-2"
          type="button"
          variant="outline"
          onClick={() => void options.refetch()}
        >
          Retry loading repositories
        </Button>
      )}
      {options.data?.disabled ? (
        <p className="mt-2 text-sm">{errors.disabled}</p>
      ) : (
        options.data &&
        (options.data.repositories.length ? (
          <form
            onSubmit={submit}
            className="mt-3 flex flex-wrap items-end gap-3"
          >
            <label className="grid min-w-0 gap-1.5 text-sm font-medium">
              Repository
              <select
                required
                value={repositoryId}
                onChange={(event) => {
                  setRepository(event.target.value);
                  request.reset();
                }}
                disabled={request.isPending}
                className="h-9 min-w-0 rounded-md border bg-background px-2 text-sm font-normal"
              >
                <option value="">Select a repository</option>
                {options.data.repositories.map((repo) => (
                  <option key={repo.id} value={repo.id}>
                    {repo.fullName}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid w-32 gap-1.5 text-sm font-medium">
              PR number
              <Input
                required
                type="number"
                min={1}
                max={2147483647}
                step={1}
                value={prNumber}
                disabled={request.isPending}
                onChange={(event) => {
                  setPrNumber(event.target.value);
                  request.reset();
                }}
              />
            </label>
            <label className="flex h-9 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={privateReview}
                aria-describedby="pre-review-visibility"
                disabled={request.isPending}
                onChange={(event) => {
                  setPrivateReview(event.target.checked);
                  request.reset();
                }}
              />
              Private pre-review
            </label>
            <Button
              type="submit"
              disabled={!repositoryId || !prNumber || request.isPending}
            >
              {request.isPending
                ? "Requesting…"
                : privateReview
                  ? "Request pre-review"
                  : "Request review"}
            </Button>
            <p
              id="pre-review-visibility"
              className="w-full text-sm text-muted-foreground"
            >
              {privateReview
                ? "Only you can see this result in PRism. It uses the repository review quota. To prevent a separate automatic GitHub review, pause automatic reviews or enable Skip drafts until ready for a draft PR."
                : "Publishes the result to GitHub. Manual requests can run while automatic reviews are paused."}
            </p>
          </form>
        ) : (
          <Link
            className="mt-2 block text-sm underline"
            href="/dashboard/repository"
          >
            Connect a repository first
          </Link>
        ))
      )}
      {request.isError && (
        <p className="mt-3 text-sm" role="alert">
          The review could not be requested. Try again.
        </p>
      )}
      {request.data && (
        <p className="mt-3 text-sm" role="status">
          {request.data.status === "queued" ||
          request.data.status === "existing" ? (
            <>
              {request.data.status === "queued"
                ? "Review queued."
                : "A review already exists for this revision. No additional quota used."}{" "}
              <Link
                className="underline"
                href={`/dashboard/reviews/${request.data.reviewId}`}
              >
                Open review
              </Link>
            </>
          ) : (
            errors[request.data.status]
          )}
        </p>
      )}
    </section>
  );
}
