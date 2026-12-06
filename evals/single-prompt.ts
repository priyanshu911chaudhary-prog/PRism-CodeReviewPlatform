import { readyContext } from "../src/modules/ai/lib/index-lifetime";
import { namespace } from "../src/modules/ai/lib/index-batches";
import { retrieveContext } from "../src/modules/ai/lib/rag";
import { generateText } from "ai";
import { google } from "../src/lib/ai";
import type { PrismaClient } from "../src/generated/prisma/client";
export function baseline(db: PrismaClient) {
  return {
    retrieve: (r: { id: string }, title: string, description: string) =>
      readyContext(db, r.id, (s) =>
        retrieveContext(
          "PR Title: " + title + "\nPR Description: " + description,
          r.id,
          namespace(s),
          s.sha,
          3,
        ),
      ),
    generate: async (
      title: string,
      description: string,
      diff: string,
      context: string[],
    ) =>
      (
        await generateText({
          model: google("gemini-3.6-flash"),
          prompt: `
                Review the following Pull Request for the codebase.

                PR Title: ${title}
                PR Description: ${description}
                Diff: ${diff}

                Context from codebase:
                ${context.join("\n\n")}

                Provide a detailed review including:
                1. Code quality
                2. Best practices
                3. Potential bugs
                4. Security vulnerabilities
                5. Performance improvements
                6. Test coverage
                7. Documentation
                8. Style and formatting

                Structure your review as follows:
                # Code Quality
                ...

                # Best Practices
                ...

                # Potential Bugs
                ...

                # Security Vulnerabilities
                ...

                # Performance Improvements
                ...

                # Test Coverage
                ...

                # Documentation
                ...

                # Style and Formatting
                ...

                and format your response in mardown
                `,
        })
      ).text,
  };
}
