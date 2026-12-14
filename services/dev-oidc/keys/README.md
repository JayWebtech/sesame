# TEST ONLY — public signing key

`dev-test-key.json` is the private RS256 key of the **Dev Test Issuer**
(`https://dev-oidc.sesame.local`). It is committed on purpose so that anyone can
run the full ZK flow locally against the shared testnet deployment without
configuring OAuth.

Consequence: anyone can mint ID tokens for this issuer. Accounts protected *only*
by the Dev Test Issuer are not secure. The issuer is registered on testnet with
`is_test = true` and must never be enabled on mainnet.
