# Security Policy

## Supported Versions

This project has no numbered releases. The website (https://ceylonsharks.com) and its
backend are deployed continuously from the `main` branch, so only the **current live
version** receives security fixes.

| Component                                          | Supported          |
| -------------------------------------------------- | ------------------ |
| Website on `main` (https://ceylonsharks.com)       | :white_check_mark: |
| Admin panel and availability pages (`/admin`, `/availability`) | :white_check_mark: |
| Availability/admin backend (`backend/`, AWS)       | :white_check_mark: |
| Older commits, branches and forks                  | :x:                |

## Reporting a Vulnerability

**Please don't report security issues in public GitHub issues, pull requests or
discussions.**

Report them privately through GitHub instead:

1. Go to the repository's **Security** tab.
2. Click **Report a vulnerability**.
3. Describe the issue, including:
   - which page or endpoint is affected;
   - steps to reproduce it, or a proof of concept;
   - what an attacker could do with it.

### What to expect

This is a volunteer-run club website, so please allow for that:

- **Acknowledgement** within **5 days**.
- **An assessment** (accepted or declined, with reasons) within **14 days**.
- **Updates** at least every **14 days** while we work on an accepted issue.
- **A fix:** critical and high-severity issues are prioritised and usually fixed within
  **30 days**. We'll tell you when it's live and credit you in the advisory if you'd like.

If a report is declined, we'll explain why, for example that it's out of scope or not
exploitable.

### Scope

**In scope**
- https://ceylonsharks.com and its pages, including `/admin` and `/availability/respond`.
- The availability/admin API that those pages call.
- Code in this repository.

**Out of scope**
- Denial-of-service or load testing, and anything that floods the site, API or emails.
- Social engineering, phishing or physical attacks on club members.
- Vulnerabilities in GitHub Pages, AWS, Google or other third-party services themselves.
  Please report those to the provider.
- Findings without a demonstrated impact, such as missing security headers that GitHub
  Pages doesn't let us set, or generic automated-scanner output.

### Testing guidelines

When looking into an issue, please:
- use only your own accounts and data, and never access, change or delete other people's
  data. Stop as soon as you've shown the issue exists;
- don't send emails to, or submit availability on behalf of, real players;
- keep request rates low and avoid automated scanners against the live API;
- give us reasonable time to fix the issue before disclosing it publicly.

We won't take action against anyone who follows this policy and reports in good faith.
