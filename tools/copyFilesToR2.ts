// Copies a library's files from Supabase to R2, fetching each again from where it came from: Zotero, or the paper's
// own site. Run in the library's source-sync container: npm run files:copy-to-r2. It only counts what it finds nowhere.
//   -- --from-openalex  also takes OpenAlex's copies, $0.01 each out of the key's daily allowance, $20 of it left alone
//   -- --full-search    also looks where the import's slower search does
//   -- --uploads-from-supabase  has Supabase send what came from nowhere else: uploads, drafts and withdrawn files
//   -- --from-supabase  has Supabase send all the rest, which it charges for
import { openLibraryDatabaseProcess } from "../src/config/library-config/process";
import type { LibraryServerConfig } from "../src/config/library-config/schema";
import { copyFilesToR2 } from "../src/lib/admin/copy-files-to-r2";
import { storedPdfLink } from "../src/lib/openscholar-service";
import { createManifestSourceCredentialResolver } from "../src/lib/source-ingestion/credentials";

const LANES = Number(process.env.COPY_LANES ?? 24);

const asked = (flag: string) => process.argv.includes(flag);

/** What Supabase may send. */
function supabaseSends() {
	if (asked("--from-supabase")) return "everything";
	return asked("--uploads-from-supabase") ? "uploads" : "nothing";
}

function openAlexAllowance({ services }: LibraryServerConfig) {
	const apiKey = services.openAlex?.apiKey;
	return asked("--from-openalex") && apiKey ? { apiKey, reserveUsd: 20 } : undefined;
}

function fullSearch({ authentication }: LibraryServerConfig) {
	if (!asked("--full-search")) return undefined;
	return { stored: (paper: Parameters<typeof storedPdfLink>[1]) => storedPdfLink(authentication.openScholar, paper) };
}

async function main() {
	const library = await openLibraryDatabaseProcess();
	const { config } = library;
	try {
		const tally = await copyFilesToR2(library.databaseResource.database, config.services.storage, {
			openAlex: openAlexAllowance(config),
			fullSearch: fullSearch(config),
			fromSupabase: supabaseSends(),
			credentials: createManifestSourceCredentialResolver(config.sources),
			lanes: LANES,
			onProgress: (progress) => console.log(new Date().toISOString(), JSON.stringify(progress)),
		});
		console.log("Files copied to R2", JSON.stringify(tally));
		// A file that failed must not look like a finished run.
		if (tally.failed) process.exitCode = 1;
	} finally {
		await library.close();
	}
}

main().then(
	() => process.exit(process.exitCode ?? 0),
	(error: unknown) => {
		console.error(error);
		process.exit(1);
	},
);
