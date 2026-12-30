# NHC Stage 2 on Codex Cloud

Use Cloud Desktop for an isolated pilot. Extract the source bundle into the Cloud task workspace. Restore production configuration only through approved environment settings.

## Smoke test in shared Chrome

1. Check that Node.js is version 24.10 or later and ImageMagick is available as `magick` or `convert`.
2. Run `node --test test/*.test.js`. The Drive fixture exercises intake, photo output, price reconciliation, automatic poster and video generation, the WTL channel map, default channel inclusion, two research outputs and automatic technical completion. It uses media renderer fixtures so the commands below still need a Linux smoke test.
3. Run `NHC_APP_PORT=3060 NHC_DATA_DIR="$PWD/var/cloud-pilot" node src/webapp.js`.
4. In Cloud Desktop's shared Chrome, open `http://127.0.0.1:3060`. This opens an isolated local-mode portal against a new database.
5. Exercise Linux image processing with a synthetic picture:

```sh
editor=$(command -v magick || command -v convert)
test -n "$editor" &&
"$editor" -size 160x120 gradient:gray-white png:var/cloud-pilot/smoke.png &&
node --input-type=module -e "import {readFile,writeFile} from 'node:fs/promises'; import {editStage2Photo} from './src/stage2.js'; const path='var/cloud-pilot/smoke'; await writeFile(path+'.jpg',await editStage2Photo(await readFile(path+'.png'),'image/png'));"
```

## Connect a staff pilot

The Run Stage 2 action uses the existing authenticated staff portal, automation Drive account and registered case records. Use a separate pilot database and Drive folder before deciding on a production migration. Configure the Google OAuth redirect for the exact portal origin and authorize Drive from the staff Settings page. Use a case that has both raw flags set and its materials in the matching Drive folder.

For a staff-only pilot with environment variables supplied by the host, start the app with `node src/webapp.js --production --staff`. It uses the configured SQLite data directory. Keep the live 5057 webhook on its existing server during this pilot.

For real poster/video jobs, install FFmpeg and FFprobe and make sure the FFmpeg build supports libx264 and drawtext. Install a font such as DejaVu Sans. Set `NHC_STAGE2_POSTER_TEMPLATE` to the absolute path to the approved SVG. The included SVG is an example for review. The layout supports `{{photo}}`, `{{title}}`, `{{location}}`, `{{type}}`, `{{price}}`, `{{cta}}`, `{{action}}`, `{{background}}` and `{{accent}}`. Only use a trusted local template, with no remote artwork references.

For WTL, set `NHC_STAGE2_CONTENT_CONFIG` to the absolute path to a JSON file with `channels.WTL`. It must contain 24 objects in official order, each with `id` (CW01–CW24), `name` and boolean `applicable`. A WTS mapping can be supplied as `channels.WTS` for a deployment where standard subsale is not the appropriate default.

The Kita Bayu run used `deploy/stage2-poster-template.svg` and `deploy/stage2-wtl-channels.json`. The WTL file follows the channel order in the consolidated SOP and sets rental and property-category applicability for internal drafts. For portable Windows media tools, set `NHC_STAGE2_IMAGEMAGICK_DIR` to the directory containing `magick.exe` and `NHC_STAGE2_FFMPEG_DIR` to the directory containing both `ffmpeg.exe` and `ffprobe.exe`.

Optional `NHC_STAGE2_LOCAL_MODEL=YES` uses the locally served `nhc-stage2` Ollama model to classify visible scenes before the portal sorts photos. The portal calls the loopback address only. With the local classifier disabled, explicit photo labels are used where possible and unclassified photos go to Lain-lain. The Express job also directs the Codex Cloud task to classify originals visually. The draft workflow does not call OpenAI's API.

Set optional `NHC_STAGE2_SEARCH_URL` to the authorised SearXNG search endpoint (enable JSON). The search tool receives only property type and area taken from the public advertisement. It gathers duplicate, comparable, transaction and location candidates. Search snippets enter the Q-Series register until a staff member verifies the underlying source. Staff can also add evidence directly.

In **Profile → Stage 2 · Content**, select **Run Stage 2 Agent** if the worker has not yet processed the listing. Express Mode compares case-specific Raw Details with the original Mudah URL and records its sources. Internal preparation starts and finishes without owner consent, permission to use or edit photos, or staff, platform or final approval. It uses eligible photos already in the listing archive, keeps applicable channel drafts by default, and omits a disputed price or undocumented rental period while recording the discrepancy. The video renderer verifies full decoding, duration, format and black segments. Missing listing identity, transaction type, registered reference, master poster or official channel map can still block the affected output. Publishing and messaging remain disabled.

Step 4 writes two reports in `Client ID/Stage 2/Research`: **Market Research & Analysis** contains asking comparisons, rental evidence, verified transactions and source limitations. **USP & SEO Keyword** contains the supported USPs and distinct keywords together with their counts. Search candidates stay pending until their evidence can be confirmed. The worker can prepare the research reports while marketing assets are still pending. A technically completed Stage 2 retains SOP HOLD and MARKETING HOLD.

Step 5 writes one TXT per applicable channel in `Client ID/Stage 2/Copywriting`. The versioned **00 - Report CW** lists all 24 official channel positions, status, and either the verified file link or the reason the channel was skipped, is pending, or failed. Inapplicable positions have no draft file. If the official WTL channel map is missing, report the affected positions as pending. For a configured channel, optional `propertyTypes` can restrict it to `residential`, `commercial`, `land` or `other`. Optional `reason` records the platform requirement for a channel marked inapplicable. Drafts include an internal reference to the Stage 2 research and relevant SEO and USP evidence.

Step 6 saves `Client ID/Stage 2/Report/Master Marketing Report.docx`. It embeds the ordered enhanced photos and poster, links to the actual MP4, and includes the full Market Research & Analysis, USP & SEO Keyword and 00 - Report CW outputs. The worker verifies Drive metadata and checksums, the video technical record, and the Word archive structure and embedded images. It sets Stage 2 to Completed only after Drive confirms the final report. The existing managed report is updated in place with the same Drive link on a new version.

The Stage 2 worker starts automatically after Stage 1 has registered the listing and Drive verification confirms Raw Details and Raw Photos for the same client archive. **Profile → Stage 2 · Content → Run Stage 2 Agent** rechecks the raw materials and queues the same workflow manually. The intake is saved as `Client ID/Stage 2/Stage 2 Intake/Stage2 Intake.txt`, including when the next work is on hold.

For an active registered listing with a matching raw archive and a confirmed WTS or WTL transaction type, Stage 2 assigns a missing reference from the next number in the corresponding monthly series. The month is the listing registration month in Malaysia. Existing references are preserved, including older four-digit serials, and a month with no entries starts at 00001.

The same folder contains `Stage2 Express Job.txt`. Open it from **Open Express Cloud Job** in the profile. In a Cloud task with authorised Google Drive access, read that job, open every photo and detail source it lists, and follow its Express Mode instructions. The portal does not dispatch or submit a ChatGPT message from the job link. OpenAI's documented scheduled-event triggers do not include Drive folder changes. A workspace that supports scheduled cloud tasks may poll the queue after the file access and media workflow have been verified.

Enhanced photos share one media folder at `Client ID/Stage 2/Photo`, with one subfolder per version, such as `Photo/V1` and `Photo/V2`. The Residential order is front building, living, dining, kitchen, bedrooms and other. The Commercial order is building, interior and other. Missing groups are skipped. The file number records the position, and the gallery and video use that same order.

Step 3 accepts common raster formats supported by the installed decoder, including WebP, JPEG, PNG, GIF, BMP, TIFF, HEIC, HEIF, AVIF and JPEG XL. Images are rendered as JPEG. For animated or multi-page image files, the worker uses the first frame. In a case-specific Mudah archive, existing listing-tagged files are used directly. Older files with CDN-generated names must match an image identifier observed in the exact listing gallery. The comparison ignores the extension so that a downloaded WebP can match the corresponding JPEG gallery URL.

For land, only visually verified photos of the land itself qualify. Documents, title deeds, maps, plans, mixed land and document images, and uncertain photos stay in raw. The portal worker holds land photo production until visual classification is available. Use labels for land overview, frontage, visible route, surface condition and other visible parts of the land. Keep the poster template in deployment configuration. The worker renders drafts in the revision folder and moves each verified final PNG to its version subfolder under `Client ID/Stage 2/Poster` when Stage 2 completes. Save video files in `Client ID/Stage 2/Video`.

Additional research fields include `independent` for comparables, `amount`, `areaSqft`, `transactionScope` for actual transactions, and `marketingEligible` for verified facts that can be used for USPs. For a photo observation used as a video caption, use `PHOTO OBSERVATION` and set `evidence` to the original photo's Drive file ID. The listing title, location and price are taken from the checked portal record.
