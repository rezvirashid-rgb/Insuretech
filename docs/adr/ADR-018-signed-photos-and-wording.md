# ADR-018: Signed photos, and policy wording made from the rules

Status: Accepted (core release 2). Ideas 5 and 3.

## Signed photos
1. The server asks for a photo and gives a one-time number. The request lasts 10 minutes and works once.
2. The phone signs that number, the fingerprint of the picture, the time and the place. The key is made in the browser and cannot be exported.
3. The server calculates the fingerprint itself, when the photo arrives and again each time staff open it.
4. Any other photo is marked **unsigned**. It is accepted, never punished.
5. The same picture on a second claim raises a fraud signal.

**What this proves:** the file has not changed since that phone signed it. **What it does not prove:** that the scene is real, that a camera was used, or that the reported place is true. The staff screen says so. Stronger proof needs a native app with device attestation.

## Wording from rules
1. The policy text is written by code from the product rules, in English and Bangla. Nobody writes wording that the claims engine then has to follow.
2. The text on the quote and on the policy is the same, for the plan that was chosen.
3. "Would I be paid?" works before buying. It uses the rules that pay claims and always states the waiting period.

## Honest limits
- Photos are stored in the database, up to 1.5 MB each. They must move to file storage before real use.
- A browser that clears its data gets a new key. Keys are not tied to a verified device.
- The wording is plain language, not a legal document. A lawyer and IDRA must approve real wording, and the Bangla needs a native legal reader.
