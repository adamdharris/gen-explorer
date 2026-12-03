# Security policy

## Supported versions

Only the latest commit on `main` is supported.

## Report a vulnerability

Use GitHub private vulnerability reporting: open the Security tab of this repository and choose "Report a vulnerability". Do not open a public issue for a security problem.

Please include the affected file or route, the steps to reproduce, and the impact you expect. You will get a reply within 7 days.

## Scope

The explorer is a static page set plus a local service (`code-modernise/analysis/explorer/service/`) that binds to `127.0.0.1`. It is meant to run on one person's PC. Reports about exposing the service to a network are welcome, but the supported setup is local only.

## Data

Never put real client code, names or credentials in an issue, a pull request or a report. Use the synthetic `sample_orders` slice to show a problem.
