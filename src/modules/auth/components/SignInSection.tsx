import type { ReactNode } from "react";

export default function SignInSection({ children }: { children: ReactNode }) {
  return (
    <section
      id="sign-in"
      className="py-24 border-t bg-muted/30 w-full flex items-center justify-center"
    >
      <div className="w-full max-w-md">{children}</div>
    </section>
  );
}
