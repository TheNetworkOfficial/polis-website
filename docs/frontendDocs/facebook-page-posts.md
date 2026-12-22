# Organization Facebook Page posts

In **Publishing**, choose **Connected accounts** and then **View Page posts** on the connected Facebook Page. The route is `/workspace/{scopeType}/{scopeId}/more/social-connections` for a coalition or candidate. Each card lists recent eligible posts published through Polis. The message, Page name, time, optional image and Facebook link come from the backend’s current Facebook response. If a read fails, the website clears the list.

The control requires a workspace manager and `canManageFacebookPosts: true` from the connection service. Each post needs explicit `canEdit` or `canDelete` for the corresponding action. Posts that require moderation can remain readable while editing is disabled. Existing draft submission and review still take place in the organization composer.

**Edit post** updates only the Facebook message. **Delete post** requires a separate **Confirm delete** action. The original Polis post remains intact. A successful edit must return the requested message and a new version for the same opaque post key. The deletion receipt must include the matching key and an explicit successful deletion.

If confirmation is delayed, wait 30 seconds and choose **Reload posts**. This performs a fresh read. The website never retries a mutation automatically. A matching entry in `unpublishedIds` reports that Facebook no longer lists the Page post as published. A missing row or a different entry cannot confirm the selected post’s status. Only an explicit deletion receipt confirms deletion.

The authenticated endpoint is `GET /api/organizations/{scopeType}/{scopeId}/social/connections/{connectionId}/facebook-posts`. Writes append the opaque post key to this URL. PATCH sends the version and a trimmed message of up to 5,000 UTF-16 code units. DELETE sends the version. Each request checks the active actor, workspace, connection and mounted view again before dispatch and before display. The backend must reauthorize each operation.

## Connecting and composing

Facebook, Instagram and Threads explain access before sign-in. Instagram shows the numeric Instagram account ID on the private account screen to the account owner or workspace manager. Internal connection keys stay out of the visible target list. Select Instagram in the composer to see the photo or Reel format. Add hashtags in the caption. This uses the existing publishing payload.

## Local checks

Build the frontend first using the repository’s normal public runtime configuration. Run the following from the website root.

```powershell
node --test tests/meta-publishing-scope.test.mjs tests/texting/organization-publishing.test.mjs tests/texting/publication-moderation.test.mjs
node tests/facebook-page-posts-browser.cjs
```

The browser test uses local HTML and CSS with synthetic authenticated responses. Set `POLIS_CHROMIUM_PATH` to a compatible Chromium executable when needed. The test accepts an optional directory containing `proof.json` and the three packaged scripts. Set `POLIS_TEST_SCREENSHOTS` to a local directory to retain screenshots.

For the preserved production route families, `python -B scripts/package-facebook-page-assets.py EXISTING_RELEASE CANDIDATE` checks the three parent hashes and creates separate general, geocoding and organization publishing bundles. Use a fresh candidate directory. The build does not change a website or provider configuration.
