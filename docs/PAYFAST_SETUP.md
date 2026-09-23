# PayFast setup for PULSEA

## Supabase Edge Function secrets

Set these as Supabase secrets. Do not put the passphrase or merchant credentials in the browser.

```
PAYFAST_MERCHANT_ID=
PAYFAST_MERCHANT_KEY=
PAYFAST_PASSPHRASE=
PAYFAST_SANDBOX=true
PULSEA_CLIENT_URL=https://app.pulsea.co.za
```

Optional Split Payments settings:

```
PAYFAST_SPLIT_MERCHANT_ID=
PAYFAST_SPLIT_PERCENTAGE=
PAYFAST_SPLIT_MINIMUM_CENTS=
PAYFAST_SPLIT_MAXIMUM_CENTS=
```

PULSEA currently reads the percentage from `PAYFAST_SPLIT_PERCENTAGE`. The minimum/maximum variables are reserved for a later configuration pass; they are not currently consumed by the checkout function.

## PayFast ITN

Configure the PayFast notify URL as:

`https://zmtowqobvcrghtnuossz.supabase.co/functions/v1/payfast-itn`

The ITN endpoint is intentionally public at the HTTP layer. It does not create a ticket just because a browser says payment succeeded. It verifies the PayFast signature, source IP, merchant ID, payment amount and PayFast validation response before finalizing the ticket.

## Sandbox first

Keep `PAYFAST_SANDBOX=true` while testing. Use the PayFast sandbox credentials for sandbox transactions. Do not switch to live credentials until the sandbox flow has passed the end-to-end test.

## Split Payments ownership

For a commission model, PayFast's Split Payments uses a primary merchant account and a secondary PayFast account. The primary account enables Split Payments and authorizes the secondary merchant ID. The secondary account's Merchant ID and Merchant Key are then used in the custom integration.

Before enabling the split configuration in PULSEA, decide which account is the primary merchant for each venue/event and which account should receive the PULSEA commission.

## What you should provide after account creation

For the implementation, the values needed are:

- Merchant ID
- Merchant Key
- Passphrase
- Confirmation that the account is enabled for the required payment methods
- Confirmation that Split Payments is enabled if you want PULSEA's percentage commission to be transferred automatically

Never paste the passphrase, Merchant Key or any private credential into `Pulsea_client/index.html`, GitHub source, or a public environment variable.
