import { Item, ListItem } from "@/app/api/item/types";
import ResourceData from "./ResourceData";
import { useTranslations } from "next-intl";
import { Author } from "@/app/api/item/types";
import { InstitutionLogo } from "@/components/library/LibraryIdentity";
import { findInstitutionWithLogo } from "@/config/library-config/institutions";
import { useLibraryConfig } from "@/context/LibraryConfigProvider";

function toInitials(name?: string) {
	if (!name) return '';
	return name.split(' ').map(n => n[0]).join('. ') + ".";
}

function formatAPAAuthor(authors: Author[], t: ReturnType<typeof useTranslations>) {
	function authorString(author: Author) {
		if (author.name) return author.name;
		return [author.lastName, toInitials(author.firstName)].filter(Boolean).join(", ")
	}

	if (!authors || authors.length === 0) return '';
	
	if (authors.length <= 2) {
		return authors
			.map(authorString)
			.join(' & ');
	}
	
	const firstAuthor = authors.find(author => author.lastName || author.name);
	if (!firstAuthor) return '';
	return authorString(firstAuthor) + " " + t("etAl");
}

type InstitutionWithLogo = ReturnType<typeof findInstitutionWithLogo>;

/** What the byline says about who wrote a record: its authors in APA form and a highlighted institution's logo. Null when it has neither. */
export function useAuthorLine(itemData: Item | ListItem | undefined): { text: string; institution: InstitutionWithLogo } | null {
	const t = useTranslations("ui");
	const { institutions: configuredInstitutions } = useLibraryConfig();
	if (!itemData?.creators?.length) return null;
	const institution = findInstitutionWithLogo(configuredInstitutions, itemData.institution);
	const text = formatAPAAuthor(itemData.creators as Author[], t);
	return institution || text ? { text, institution } : null;
}

export default function ResourceAuthors({ line }: { line: NonNullable<ReturnType<typeof useAuthorLine>> }) {
	const t = useTranslations("ui");
	const { text, institution } = line;
	return (
		<span className="flex min-w-0 max-w-80 items-center gap-2">
			{institution?.logoUrl && (
				<InstitutionLogo
					alt={t("institutionLogoAlt", { name: institution.name })}
					logoUrl={institution.logoUrl}
				/>
			)}
			{/* The names themselves are cut with an ellipsis: a flex row clips its text without one. */}
			<span className="truncate">{text}</span>
		</span>
	);
}
