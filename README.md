# InvoiceXML GitHub Action

Check EN 16931 and Peppol BIS 3.0 invoice XML files in a repository before they are merged.

The action posts each matching file to the live validator:

`POST https://invoice.harmonycompliance.co.uk/api/validate`

That route was checked live on 28 December 2026. `POST https://invoice.harmonycompliance.co.uk/api/v1/validate` returns HTTP 404, so this action does not use it.

InvoiceXML is one of the 34 compliance tools on the [Harmony Compliance hub](https://harmonycompliance.co.uk). AI agents can reach 27 MCP tools through the gateway at `https://harmonycompliance.co.uk/mcp`. Plain-English fixes for common invoice and HMRC error codes are at [harmonycompliance.co.uk/errors](https://harmonycompliance.co.uk/errors).

## Use it in a workflow

```yaml
name: Invoice check
on: [pull_request]
jobs:
  invoicexml:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: harmony-compliance/invoicexml-action@v1
        with:
          files: "**/*.xml"
          fail-on-error: "true"
          # api-key: ${{ secrets.HARMONY_API_KEY }}
```

## Inputs

| Input | Default | Meaning |
| --- | --- | --- |
| `files` | `**/*.xml` | Which XML files to check. Separate several globs with commas. |
| `api-key` | empty | Optional key. Free preview works without one. Sent as `X-Harmony-Key`, and also as `X-API-Key`. |
| `fail-on-error` | `true` | When `true`, a failed invoice fails the job. When `false`, findings are reported and the job still passes. |
| `endpoint` | `https://invoice.harmonycompliance.co.uk/api/validate` | Override only if the live route changes. |

## What you see

- A passing file gets a GitHub `notice`.
- A failing file gets a GitHub `error` annotation for each finding.
- The job summary is a Markdown table with the result and an audit-receipt column.

The free preview does not return a signed receipt. In that case the summary says so and links to the proof checker at https://harmonycompliance.co.uk/verify. If a later paid response includes a receipt link, that link is shown instead.

## Test locally

```bash
cd invoicexml-action
node --test test/action.test.mjs
```

## Contact

[InvoiceXML](https://invoice.harmonycompliance.co.uk) · [hello@harmonycompliance.co.uk](mailto:hello@harmonycompliance.co.uk)
