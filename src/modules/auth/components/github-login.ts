export async function githubLogin(
  signIn: () => Promise<{ error: unknown }>,
  loading: (value: boolean) => void,
  error: (message: string | null) => void,
) {
  error(null);
  loading(true);
  try {
    const result = await signIn();
    if (!result.error) return;
  } catch {
    // Treat thrown network errors and rejected sign-ins alike.
  }
  loading(false);
  error("Failed to sign in with GitHub. Please try again.");
}
