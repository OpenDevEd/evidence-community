// The test libraries and the stand-in OpenScholar service use these identities.
export const acceptanceOpenScholar = {
	amber: {
		libraryId: "kh7ejpj5mm3s2pvwmz9n08b2v98d3kn5",
		machineCredential: "els_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
		secret: "amber-acceptance-auth-secret-0000000000000000",
	},
	indigo: {
		libraryId: "kg2k5yaf2g58kz9kw7h3k2j3v6zq5h4p",
		machineCredential: "els_ccccccccccccccccccccccccccccccccccccccccccc",
		secret: "indigo-acceptance-auth-secret-000000000000000",
	},
} as const;

/** Common inputs for rendering the acceptance stack, including the Compose contract check. */
export function acceptanceEnvironment(runtimeDirectory: string, keepRunning: boolean) {
	return {
		EVIDENCE_LIBRARY_ACCEPTANCE_OWNER_PID: String(process.pid),
		EVIDENCE_LIBRARY_ACCEPTANCE_OPENSCHOLAR_AMBER_LIBRARY_ID:
			acceptanceOpenScholar.amber.libraryId,
		EVIDENCE_LIBRARY_ACCEPTANCE_OPENSCHOLAR_AMBER_MACHINE_CREDENTIAL:
			acceptanceOpenScholar.amber.machineCredential,
		EVIDENCE_LIBRARY_ACCEPTANCE_OPENSCHOLAR_INDIGO_LIBRARY_ID:
			acceptanceOpenScholar.indigo.libraryId,
		EVIDENCE_LIBRARY_ACCEPTANCE_OPENSCHOLAR_INDIGO_MACHINE_CREDENTIAL:
			acceptanceOpenScholar.indigo.machineCredential,
		EVIDENCE_LIBRARY_ACCEPTANCE_PERSISTENT: String(keepRunning),
		EVIDENCE_LIBRARY_ACCEPTANCE_RUNTIME_DIR: runtimeDirectory,
	};
}
