// Copies a library's files from Supabase to R2, from the web where the same file is still there. Run in the library's
// source-sync container: npm run files:copy-to-r2. It only counts what Supabase alone has, which Supabase charges to
// send; npm run files:copy-to-r2 -- --from-supabase copies that too.
import { openLibraryDatabaseProcess } from "../src/config/library-config/process";
import { copyFilesToR2 } from "../src/lib/admin/copy-files-to-r2";

const LANES = Number(process.env.COPY_LANES ?? 24);

async function main() {
	const library = await openLibraryDatabaseProcess();
	try {
		const tally = await copyFilesToR2(library.databaseResource.database, library.config.services.storage, {
			fromSupabase: process.argv.includes("--from-supabase"),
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
