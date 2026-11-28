const INSTALLATION_ID = /^[1-9][0-9]{0,19}$/;

/** Selects an existing GitHub App installation without changing token scopes. */
export const githubInstallationOptions = (
  configured: string | undefined
): { installationId?: string } => {
  if (configured === undefined) {
    return {};
  }
  if (!INSTALLATION_ID.test(configured)) {
    throw new Error(
      "GITHUB_INSTALLATION_ID must be a positive numeric installation ID."
    );
  }
  return { installationId: configured };
};

/** Resolve once so channel fallback and narrowed leases cannot select different installations. */
export const GITHUB_INSTALLATION = githubInstallationOptions(
  process.env.GITHUB_INSTALLATION_ID
);
