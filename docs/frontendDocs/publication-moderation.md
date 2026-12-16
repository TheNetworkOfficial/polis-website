# Publication review in the web composer

Review admission remains off. The page sends the capability header and upload metadata only when the runtime setting `publicationModerationClient` is the boolean `true`. That setting does not enable review in the backend.

The primary upload, selected image cover, post metadata and personal publication share one draft ID and audience. Organization uploads use the existing request ID. A reviewer approving an unchanged draft submits its current version and leaves the original media bindings intact. Replacing media clears the prior upload and cover IDs. The backend remains responsible for deciding which formats and edits it accepts.

An HTTP 202 response or a pending moderation state suppresses the published notice, download and public link even if the client setting has been turned off. A later profile or organization queue refresh reads the current status. A held profile tile has no playback or engagement controls. Organization review accepts unexpired HTTPS previews from the authorized draft response. A missing or expired grant shows an unavailable preview.

Run the browser-side contract tests with `node --test tests/texting/publication-moderation.test.mjs tests/texting/organization-publishing.test.mjs`. They use simulated requests and do not enable review, publish posts or contact media providers.
