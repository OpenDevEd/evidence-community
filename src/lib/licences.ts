import { z } from "zod";
import { collapseWhitespace } from "@/lib/whitespace";

// Every licence Zenodo takes for a record, by its id, English title and the link to its terms (empty where Zenodo has none;
// ncgl-uk-2.0's is corrected, Zenodo links it to Apache 2.0's): Zenodo's licence vocabulary,
// https://zenodo.org/api/vocabularies/licenses?size=1000, read on 17 November 2026 (444 licences). Openscholar's
// publishing settings use the same list (openalex-count lib/zenodo-licences.ts).

export const ZENODO_LICENCES: ReadonlyArray<readonly [id: string, title: string, url: string]> = [
	["glide", "3dfx Glide License", "http://www.users.on.net/~triforce/glidexp/COPYING.txt"],
	["abstyles", "Abstyles License", "https://fedoraproject.org/wiki/Licensing/Abstyles"],
	["afl-1.1", "Academic Free License v1.1", "http://opensource.linux-mirror.org/licenses/afl-1.1.txt"],
	["afl-1.2", "Academic Free License v1.2", "http://opensource.linux-mirror.org/licenses/afl-1.2.txt"],
	["afl-2.0", "Academic Free License v2.0", "http://wayback.archive.org/web/20060924134533/http://www.opensource.org/licenses/afl-2.0.txt"],
	["afl-2.1", "Academic Free License v2.1", "http://opensource.linux-mirror.org/licenses/afl-2.1.txt"],
	["afl-3.0", "Academic Free License v3.0", "http://www.rosenlaw.com/AFL3.0.htm"],
	["ampas", "Academy of Motion Picture Arts and Sciences BSD", "https://fedoraproject.org/wiki/Licensing/BSD#AMPASBSD"],
	["apl-1.0", "Adaptive Public License 1.0", "https://opensource.org/licenses/APL-1.0"],
	["adobe-glyph", "Adobe Glyph List License", "https://fedoraproject.org/wiki/Licensing/MIT#AdobeGlyph"],
	["apafml", "Adobe Postscript AFM License", "https://fedoraproject.org/wiki/Licensing/AdobePostscriptAFM"],
	["adobe-2006", "Adobe Systems Incorporated Source Code License Agreement", "https://fedoraproject.org/wiki/Licensing/AdobeLicense"],
	["agpl-1.0-only", "Affero General Public License v1.0 only", "http://www.affero.org/oagpl.html"],
	["agpl-1.0-or-later", "Affero General Public License v1.0 or later", "http://www.affero.org/oagpl.html"],
	["afmparse", "Afmparse License", "https://fedoraproject.org/wiki/Licensing/Afmparse"],
	["against-drm", "Against DRM", "http://www.opendefinition.org/licenses/against-drm"],
	["aladdin", "Aladdin Free Public License", "http://pages.cs.wisc.edu/~ghost/doc/AFPL/6.01/Public.htm"],
	["adsl", "Amazon Digital Services License", "https://fedoraproject.org/wiki/Licensing/AmazonDigitalServicesLicense"],
	["amdplpa", "AMD's plpa_map.c License", "https://fedoraproject.org/wiki/Licensing/AMD_plpa_map_License"],
	["antlr-pd", "ANTLR Software Rights Notice", "http://www.antlr2.org/license.html"],
	["antlr-pd-fallback", "ANTLR Software Rights Notice with license fallback", "http://www.antlr2.org/license.html"],
	["apache-1.0", "Apache License 1.0", "http://www.apache.org/licenses/LICENSE-1.0"],
	["apache-1.1", "Apache License 1.1", "http://apache.org/licenses/LICENSE-1.1"],
	["apache-2.0", "Apache License 2.0", "http://www.apache.org/licenses/LICENSE-2.0"],
	["aml", "Apple MIT License", "https://fedoraproject.org/wiki/Licensing/Apple_MIT_License"],
	["apsl-1.0", "Apple Public Source License 1.0", "https://fedoraproject.org/wiki/Licensing/Apple_Public_Source_License_1.0"],
	["apsl-1.1", "Apple Public Source License 1.1", "http://www.opensource.apple.com/source/IOSerialFamily/IOSerialFamily-7/APPLE_LICENSE"],
	["apsl-1.2", "Apple Public Source License 1.2", "http://www.samurajdata.se/opensource/mirror/licenses/apsl.php"],
	["apsl-2.0", "Apple Public Source License 2.0", "http://www.opensource.apple.com/license/apsl/"],
	["artistic-1.0", "Artistic License 1.0", "https://opensource.org/licenses/Artistic-1.0"],
	["artistic-1.0-perl", "Artistic License 1.0 (Perl)", "http://dev.perl.org/licenses/artistic.html"],
	["artistic-1.0-cl8", "Artistic License 1.0 w/clause 8", "https://opensource.org/licenses/Artistic-1.0"],
	["artistic-2.0", "Artistic License 2.0", "http://www.perlfoundation.org/artistic_license_2_0"],
	["aal", "Attribution Assurance License", "https://opensource.org/licenses/attribution"],
	["bahyph", "Bahyph License", "https://fedoraproject.org/wiki/Licensing/Bahyph"],
	["barr", "Barr License", "https://fedoraproject.org/wiki/Licensing/Barr"],
	["beerware", "Beerware License", "https://fedoraproject.org/wiki/Licensing/Beerware"],
	["bittorrent-1.0", "BitTorrent Open Source License v1.0", "http://sources.gentoo.org/cgi-bin/viewvc.cgi/gentoo-x86/licenses/BitTorrent?r1=1.1&r2=1.1.1.1&diff_format=s"],
	["bittorrent-1.1", "BitTorrent Open Source License v1.1", "http://directory.fsf.org/wiki/License:BitTorrentOSL1.1"],
	["blueoak-1.0.0", "Blue Oak Model License 1.0.0", "https://blueoakcouncil.org/license/1.0.0"],
	["bsl-1.0", "Boost Software License 1.0", "http://www.boost.org/LICENSE_1_0.txt"],
	["borceux", "Borceux license", "https://fedoraproject.org/wiki/Licensing/Borceux"],
	["bsd-1-clause", "BSD 1-Clause License", "https://svnweb.freebsd.org/base/head/include/ifaddrs.h?revision=326823"],
	["bsd-2-clause", "BSD 2-Clause \"Simplified\" License", "https://opensource.org/licenses/BSD-2-Clause"],
	["bsd-2-clause-views", "BSD 2-Clause with views sentence", "http://www.freebsd.org/copyright/freebsd-license.html"],
	["bsd-3-clause", "BSD 3-Clause \"New\" or \"Revised\" License", "https://opensource.org/licenses/BSD-3-Clause"],
	["bsd-3-clause-clear", "BSD 3-Clause Clear License", "http://labs.metacarta.com/license-explanation.html#license"],
	["bsd-3-clause-no-nuclear-license", "BSD 3-Clause No Nuclear License", "http://download.oracle.com/otn-pub/java/licenses/bsd.txt?AuthParam=1467140197_43d516ce1776bd08a58235a7785be1cc"],
	["bsd-3-clause-no-nuclear-license-2014", "BSD 3-Clause No Nuclear License 2014", "https://java.net/projects/javaeetutorial/pages/BerkeleyLicense"],
	["bsd-3-clause-no-nuclear-warranty", "BSD 3-Clause No Nuclear Warranty", "https://jogamp.org/git/?p=gluegen.git;a=blob_plain;f=LICENSE.txt"],
	["bsd-3-clause-open-mpi", "BSD 3-Clause Open MPI variant", "https://www.open-mpi.org/community/license.php"],
	["bsd-4-clause", "BSD 4-Clause \"Original\" or \"Old\" License", "http://directory.fsf.org/wiki/License:BSD_4Clause"],
	["bsd-protection", "BSD Protection License", "https://fedoraproject.org/wiki/Licensing/BSD_Protection_License"],
	["bsd-source-code", "BSD Source Code Attribution", "https://github.com/robbiehanson/CocoaHTTPServer/blob/master/LICENSE.txt"],
	["bsd-3-clause-attribution", "BSD with attribution", "https://fedoraproject.org/wiki/Licensing/BSD_with_Attribution"],
	["0bsd", "BSD Zero Clause License", "http://landley.net/toybox/license.html"],
	["bsd-2-clause-patent", "BSD-2-Clause Plus Patent License", "https://opensource.org/licenses/BSDplusPatent"],
	["bsd-4-clause-uc", "BSD-4-Clause (University of California-Specific)", "http://www.freebsd.org/copyright/license.html"],
	["busl-1.1", "Business Source License 1.1", "https://mariadb.com/bsl11/"],
	["bzip2-1.0.5", "bzip2 and libbzip2 License v1.0.5", "https://sourceware.org/bzip2/1.0.5/bzip2-manual-1.0.5.html"],
	["bzip2-1.0.6", "bzip2 and libbzip2 License v1.0.6", "https://sourceware.org/git/?p=bzip2.git;a=blob;f=LICENSE;hb=bzip2-1.0.6"],
	["caldera", "Caldera License", "http://www.lemis.com/grog/UNIX/ancient-source-all.pdf"],
	["cecill-1.0", "CeCILL Free Software License Agreement v1.0", "http://www.cecill.info/licences/Licence_CeCILL_V1-fr.html"],
	["cecill-1.1", "CeCILL Free Software License Agreement v1.1", "http://www.cecill.info/licences/Licence_CeCILL_V1.1-US.html"],
	["cecill-2.0", "CeCILL Free Software License Agreement v2.0", "http://www.cecill.info/licences/Licence_CeCILL_V2-en.html"],
	["cecill-2.1", "CeCILL Free Software License Agreement v2.1", "http://www.cecill.info/licences/Licence_CeCILL_V2.1-en.html"],
	["cecill-b", "CeCILL-B Free Software License Agreement", "http://www.cecill.info/licences/Licence_CeCILL-B_V1-en.html"],
	["cecill-c", "CeCILL-C Free Software License Agreement", "http://www.cecill.info/licences/Licence_CeCILL-C_V1-en.html"],
	["cern-ohl-1.1", "CERN Open Hardware Licence v1.1", "https://www.ohwr.org/project/licenses/wikis/cern-ohl-v1.1"],
	["cern-ohl-1.2", "CERN Open Hardware Licence v1.2", "https://www.ohwr.org/project/licenses/wikis/cern-ohl-v1.2"],
	["cern-ohl-p-2.0", "CERN Open Hardware Licence Version 2 - Permissive", "https://www.ohwr.org/project/cernohl/wikis/Documents/CERN-OHL-version-2"],
	["cern-ohl-s-2.0", "CERN Open Hardware Licence Version 2 - Strongly Reciprocal", "https://www.ohwr.org/project/cernohl/wikis/Documents/CERN-OHL-version-2"],
	["cern-ohl-w-2.0", "CERN Open Hardware Licence Version 2 - Weakly Reciprocal", "https://www.ohwr.org/project/cernohl/wikis/Documents/CERN-OHL-version-2"],
	["clartistic", "Clarified Artistic License", "http://gianluca.dellavedova.org/2011/01/03/clarified-artistic-license/"],
	["mit-cmu", "CMU License", "https://fedoraproject.org/wiki/Licensing:MIT?rd=Licensing/MIT#CMU_Style"],
	["cnri-jython", "CNRI Jython License", "http://www.jython.org/license.html"],
	["cnri-python", "CNRI Python License", "https://opensource.org/licenses/CNRI-Python"],
	["cnri-python-gpl-compatible", "CNRI Python Open Source GPL Compatible License Agreement", "http://www.python.org/download/releases/1.6.1/download_win/"],
	["cpol-1.02", "Code Project Open License 1.02", "http://www.codeproject.com/info/cpol10.aspx"],
	["cddl-1.0", "Common Development and Distribution License 1.0", "https://opensource.org/licenses/cddl1"],
	["cddl-1.1", "Common Development and Distribution License 1.1", "http://glassfish.java.net/public/CDDL+GPL_1_1.html"],
	["cpal-1.0", "Common Public Attribution License 1.0", "https://opensource.org/licenses/CPAL-1.0"],
	["cpl-1.0", "Common Public License 1.0", "https://opensource.org/licenses/CPL-1.0"],
	["cdla-permissive-1.0", "Community Data License Agreement Permissive 1.0", "https://cdla.io/permissive-1-0"],
	["cdla-sharing-1.0", "Community Data License Agreement Sharing 1.0", "https://cdla.io/sharing-1-0"],
	["catosl-1.1", "Computer Associates Trusted Open Source License 1.1", "https://opensource.org/licenses/CATOSL-1.1"],
	["condor-1.1", "Condor Public License v1.1", "http://research.cs.wisc.edu/condor/license.html#condor"],
	["copyleft-next-0.3.0", "copyleft-next 0.3.0", "https://github.com/copyleft-next/copyleft-next/blob/master/Releases/copyleft-next-0.3.0"],
	["copyleft-next-0.3.1", "copyleft-next 0.3.1", "https://github.com/copyleft-next/copyleft-next/blob/master/Releases/copyleft-next-0.3.1"],
	["cc-by-1.0", "Creative Commons Attribution 1.0 Generic", "https://creativecommons.org/licenses/by/1.0/legalcode"],
	["cc-by-2.0", "Creative Commons Attribution 2.0 Generic", "https://creativecommons.org/licenses/by/2.0/legalcode"],
	["cc-by-2.5", "Creative Commons Attribution 2.5 Generic", "https://creativecommons.org/licenses/by/2.5/legalcode"],
	["cc-by-3.0-at", "Creative Commons Attribution 3.0 Austria", "https://creativecommons.org/licenses/by/3.0/at/legalcode"],
	["cc-by-3.0-us", "Creative Commons Attribution 3.0 United States", "https://creativecommons.org/licenses/by/3.0/us/legalcode"],
	["cc-by-3.0", "Creative Commons Attribution 3.0 Unported", "https://creativecommons.org/licenses/by/3.0/legalcode"],
	["cc-by-4.0", "Creative Commons Attribution 4.0 International", "https://creativecommons.org/licenses/by/4.0/legalcode"],
	["cc-by-nd-1.0", "Creative Commons Attribution No Derivatives 1.0 Generic", "https://creativecommons.org/licenses/by-nd/1.0/legalcode"],
	["cc-by-nd-2.0", "Creative Commons Attribution No Derivatives 2.0 Generic", "https://creativecommons.org/licenses/by-nd/2.0/legalcode"],
	["cc-by-nd-2.5", "Creative Commons Attribution No Derivatives 2.5 Generic", "https://creativecommons.org/licenses/by-nd/2.5/legalcode"],
	["cc-by-nd-3.0", "Creative Commons Attribution No Derivatives 3.0 Unported", "https://creativecommons.org/licenses/by-nd/3.0/legalcode"],
	["cc-by-nd-4.0", "Creative Commons Attribution No Derivatives 4.0 International", "https://creativecommons.org/licenses/by-nd/4.0/legalcode"],
	["cc-by-nc-1.0", "Creative Commons Attribution Non Commercial 1.0 Generic", "https://creativecommons.org/licenses/by-nc/1.0/legalcode"],
	["cc-by-nc-2.0", "Creative Commons Attribution Non Commercial 2.0 Generic", "https://creativecommons.org/licenses/by-nc/2.0/legalcode"],
	["cc-by-nc-2.5", "Creative Commons Attribution Non Commercial 2.5 Generic", "https://creativecommons.org/licenses/by-nc/2.5/legalcode"],
	["cc-by-nc-3.0", "Creative Commons Attribution Non Commercial 3.0 Unported", "https://creativecommons.org/licenses/by-nc/3.0/legalcode"],
	["cc-by-nc-4.0", "Creative Commons Attribution Non Commercial 4.0 International", "https://creativecommons.org/licenses/by-nc/4.0/legalcode"],
	["cc-by-nc-nd-1.0", "Creative Commons Attribution Non Commercial No Derivatives 1.0 Generic", "https://creativecommons.org/licenses/by-nd-nc/1.0/legalcode"],
	["cc-by-nc-nd-2.0", "Creative Commons Attribution Non Commercial No Derivatives 2.0 Generic", "https://creativecommons.org/licenses/by-nc-nd/2.0/legalcode"],
	["cc-by-nc-nd-2.5", "Creative Commons Attribution Non Commercial No Derivatives 2.5 Generic", "https://creativecommons.org/licenses/by-nc-nd/2.5/legalcode"],
	["cc-by-nc-nd-3.0-igo", "Creative Commons Attribution Non Commercial No Derivatives 3.0 IGO", "https://creativecommons.org/licenses/by-nc-nd/3.0/igo/legalcode"],
	["cc-by-nc-nd-3.0", "Creative Commons Attribution Non Commercial No Derivatives 3.0 Unported", "https://creativecommons.org/licenses/by-nc-nd/3.0/legalcode"],
	["cc-by-nc-nd-4.0", "Creative Commons Attribution Non Commercial No Derivatives 4.0 International", "https://creativecommons.org/licenses/by-nc-nd/4.0/legalcode"],
	["cc-by-nc-sa-1.0", "Creative Commons Attribution Non Commercial Share Alike 1.0 Generic", "https://creativecommons.org/licenses/by-nc-sa/1.0/legalcode"],
	["cc-by-nc-sa-2.0", "Creative Commons Attribution Non Commercial Share Alike 2.0 Generic", "https://creativecommons.org/licenses/by-nc-sa/2.0/legalcode"],
	["cc-by-nc-sa-2.5", "Creative Commons Attribution Non Commercial Share Alike 2.5 Generic", "https://creativecommons.org/licenses/by-nc-sa/2.5/legalcode"],
	["cc-by-nc-sa-3.0", "Creative Commons Attribution Non Commercial Share Alike 3.0 Unported", "https://creativecommons.org/licenses/by-nc-sa/3.0/legalcode"],
	["cc-by-nc-sa-4.0", "Creative Commons Attribution Non Commercial Share Alike 4.0 International", "https://creativecommons.org/licenses/by-nc-sa/4.0/legalcode"],
	["cc-by-sa-1.0", "Creative Commons Attribution Share Alike 1.0 Generic", "https://creativecommons.org/licenses/by-sa/1.0/legalcode"],
	["cc-by-sa-2.0-uk", "Creative Commons Attribution Share Alike 2.0 England and Wales", "https://creativecommons.org/licenses/by-sa/2.0/uk/legalcode"],
	["cc-by-sa-2.0", "Creative Commons Attribution Share Alike 2.0 Generic", "https://creativecommons.org/licenses/by-sa/2.0/legalcode"],
	["cc-by-sa-2.5", "Creative Commons Attribution Share Alike 2.5 Generic", "https://creativecommons.org/licenses/by-sa/2.5/legalcode"],
	["cc-by-sa-3.0", "Creative Commons Attribution Share Alike 3.0 Unported", "https://creativecommons.org/licenses/by-sa/3.0/legalcode"],
	["cc-by-sa-4.0", "Creative Commons Attribution Share Alike 4.0 International", "https://creativecommons.org/licenses/by-sa/4.0/legalcode"],
	["cc-by-sa-3.0-at", "Creative Commons Attribution-Share Alike 3.0 Austria", "https://creativecommons.org/licenses/by-sa/3.0/at/legalcode"],
	["cc-pddc", "Creative Commons Public Domain Dedication and Certification", "https://creativecommons.org/licenses/publicdomain/"],
	["cc0-1.0", "Creative Commons Zero v1.0 Universal", "https://creativecommons.org/publicdomain/zero/1.0/legalcode"],
	["crossword", "Crossword License", "https://fedoraproject.org/wiki/Licensing/Crossword"],
	["cal-1.0", "Cryptographic Autonomy License 1.0", "http://cryptographicautonomylicense.com/license-text.html"],
	["cal-1.0-combined-work-exception", "Cryptographic Autonomy License 1.0 (Combined Work Exception)", "http://cryptographicautonomylicense.com/license-text.html"],
	["crystalstacker", "CrystalStacker License", "https://fedoraproject.org/wiki/Licensing:CrystalStacker?rd=Licensing/CrystalStacker"],
	["cua-opl-1.0", "CUA Office Public License v1.0", "https://opensource.org/licenses/CUA-OPL-1.0"],
	["cube", "Cube License", "https://fedoraproject.org/wiki/Licensing/Cube"],
	["curl", "curl License", "https://github.com/bagder/curl/blob/master/COPYING"],
	["dsl", "Design Science License", "http://www.opendefinition.org/licenses/dsl"],
	["d-fsl-1.0", "Deutsche Freie Software Lizenz", "http://www.dipp.nrw.de/d-fsl/lizenzen/"],
	["diffmark", "diffmark license", "https://fedoraproject.org/wiki/Licensing/diffmark"],
	["wtfpl", "Do What The F*ck You Want To Public License", "http://www.wtfpl.net/about/"],
	["doc", "DOC License", "http://www.cs.wustl.edu/~schmidt/ACE-copying.html"],
	["dotseqn", "Dotseqn License", "https://fedoraproject.org/wiki/Licensing/Dotseqn"],
	["dsdp", "DSDP License", "https://fedoraproject.org/wiki/Licensing/DSDP"],
	["dvipdfm", "dvipdfm License", "https://fedoraproject.org/wiki/Licensing/dvipdfm"],
	["epl-1.0", "Eclipse Public License 1.0", "http://www.eclipse.org/legal/epl-v10.html"],
	["epl-2.0", "Eclipse Public License 2.0", "https://www.eclipse.org/legal/epl-2.0"],
	["ecl-1.0", "Educational Community License v1.0", "https://opensource.org/licenses/ECL-1.0"],
	["ecl-2.0", "Educational Community License v2.0", "https://opensource.org/licenses/ECL-2.0"],
	["egenix", "eGenix.com Public License 1.1.0", "http://www.egenix.com/products/eGenix.com-Public-License-1.1.0.pdf"],
	["efl-1.0", "Eiffel Forum License v1.0", "http://www.eiffel-nice.org/license/forum.txt"],
	["efl-2.0", "Eiffel Forum License v2.0", "http://www.eiffel-nice.org/license/eiffel-forum-license-2.html"],
	["mit-advertising", "Enlightenment License (e16)", "https://fedoraproject.org/wiki/Licensing/MIT_With_Advertising"],
	["mit-enna", "enna License", "https://fedoraproject.org/wiki/Licensing/MIT#enna"],
	["entessa", "Entessa Public License v1.0", "https://opensource.org/licenses/Entessa"],
	["epics", "EPICS Open License", "https://epics.anl.gov/license/open.php"],
	["erlpl-1.1", "Erlang Public License v1.1", "http://www.erlang.org/EPLICENSE"],
	["etalab-2.0", "Etalab Open License 2.0", "https://github.com/DISIC/politique-de-contribution-open-source/blob/master/LICENSE.pdf"],
	["eudatagrid", "EU DataGrid Software License", "http://eu-datagrid.web.cern.ch/eu-datagrid/license.html"],
	["eurofound", "Eurofound license", " http://www.eurofound.europa.eu/legal-and-data-protection-notices "],
	["eupl-1.0", "European Union Public License 1.0", "http://ec.europa.eu/idabc/en/document/7330.html"],
	["eupl-1.1", "European Union Public License 1.1", "https://joinup.ec.europa.eu/software/page/eupl/licence-eupl"],
	["eupl-1.2", "European Union Public License 1.2", "https://joinup.ec.europa.eu/page/eupl-text-11-12"],
	["eurosym", "Eurosym License", "https://fedoraproject.org/wiki/Licensing/Eurosym"],
	["fair", "Fair License", "http://fairlicense.org/"],
	["mit-feh", "feh License", "https://fedoraproject.org/wiki/Licensing/MIT#feh"],
	["frameworx-1.0", "Frameworx Open License 1.0", "https://opensource.org/licenses/Frameworx-1.0"],
	["zenodo-freetoread-1.0", "Free for private use; right holder retains other rights, including distribution", ""],
	["freeimage", "FreeImage Public License v1.0", "http://freeimage.sourceforge.net/freeimage-license.txt"],
	["ftl", "Freetype Project License", "http://freetype.fis.uniroma2.it/FTL.TXT"],
	["fsfap", "FSF All Permissive License", "https://www.gnu.org/prep/maintain/html_node/License-Notices-for-Other-Files.html"],
	["fsful", "FSF Unlimited License", "https://fedoraproject.org/wiki/Licensing/FSF_Unlimited_License"],
	["fsfullr", "FSF Unlimited License (with License Retention)", "https://fedoraproject.org/wiki/Licensing/FSF_Unlimited_License#License_Retention_Variant"],
	["geogratis", "Geogratis Licence Agreement", "http://geogratis.cgdi.gc.ca/geogratis/en/licence.jsp"],
	["giftware", "Giftware License", "http://liballeg.org/license.html#allegro-4-the-giftware-license"],
	["gl2ps", "GL2PS License", "http://www.geuz.org/gl2ps/COPYING.GL2PS"],
	["glulxe", "Glulxe License", "https://fedoraproject.org/wiki/Licensing/Glulxe"],
	["agpl-3.0-only", "GNU Affero General Public License v3.0 only", "https://www.gnu.org/licenses/agpl.txt"],
	["agpl-3.0-or-later", "GNU Affero General Public License v3.0 or later", "https://www.gnu.org/licenses/agpl.txt"],
	["gfdl-1.1-only", "GNU Free Documentation License v1.1 only", "https://www.gnu.org/licenses/old-licenses/fdl-1.1.txt"],
	["gfdl-1.1-invariants-only", "GNU Free Documentation License v1.1 only - invariants", "https://www.gnu.org/licenses/old-licenses/fdl-1.1.txt"],
	["gfdl-1.1-no-invariants-only", "GNU Free Documentation License v1.1 only - no invariants", "https://www.gnu.org/licenses/old-licenses/fdl-1.1.txt"],
	["gfdl-1.1-or-later", "GNU Free Documentation License v1.1 or later", "https://www.gnu.org/licenses/old-licenses/fdl-1.1.txt"],
	["gfdl-1.1-invariants-or-later", "GNU Free Documentation License v1.1 or later - invariants", "https://www.gnu.org/licenses/old-licenses/fdl-1.1.txt"],
	["gfdl-1.1-no-invariants-or-later", "GNU Free Documentation License v1.1 or later - no invariants", "https://www.gnu.org/licenses/old-licenses/fdl-1.1.txt"],
	["gfdl-1.2-only", "GNU Free Documentation License v1.2 only", "https://www.gnu.org/licenses/old-licenses/fdl-1.2.txt"],
	["gfdl-1.2-invariants-only", "GNU Free Documentation License v1.2 only - invariants", "https://www.gnu.org/licenses/old-licenses/fdl-1.2.txt"],
	["gfdl-1.2-no-invariants-only", "GNU Free Documentation License v1.2 only - no invariants", "https://www.gnu.org/licenses/old-licenses/fdl-1.2.txt"],
	["gfdl-1.2-or-later", "GNU Free Documentation License v1.2 or later", "https://www.gnu.org/licenses/old-licenses/fdl-1.2.txt"],
	["gfdl-1.2-invariants-or-later", "GNU Free Documentation License v1.2 or later - invariants", "https://www.gnu.org/licenses/old-licenses/fdl-1.2.txt"],
	["gfdl-1.2-no-invariants-or-later", "GNU Free Documentation License v1.2 or later - no invariants", "https://www.gnu.org/licenses/old-licenses/fdl-1.2.txt"],
	["gfdl-1.3-only", "GNU Free Documentation License v1.3 only", "https://www.gnu.org/licenses/fdl-1.3.txt"],
	["gfdl-1.3-invariants-only", "GNU Free Documentation License v1.3 only - invariants", "https://www.gnu.org/licenses/fdl-1.3.txt"],
	["gfdl-1.3-no-invariants-only", "GNU Free Documentation License v1.3 only - no invariants", "https://www.gnu.org/licenses/fdl-1.3.txt"],
	["gfdl-1.3-or-later", "GNU Free Documentation License v1.3 or later", "https://www.gnu.org/licenses/fdl-1.3.txt"],
	["gfdl-1.3-invariants-or-later", "GNU Free Documentation License v1.3 or later - invariants", "https://www.gnu.org/licenses/fdl-1.3.txt"],
	["gfdl-1.3-no-invariants-or-later", "GNU Free Documentation License v1.3 or later - no invariants", "https://www.gnu.org/licenses/fdl-1.3.txt"],
	["gpl-1.0-only", "GNU General Public License v1.0 only", "https://www.gnu.org/licenses/old-licenses/gpl-1.0-standalone.html"],
	["gpl-1.0-or-later", "GNU General Public License v1.0 or later", "https://www.gnu.org/licenses/old-licenses/gpl-1.0-standalone.html"],
	["gpl-2.0-only", "GNU General Public License v2.0 only", "https://www.gnu.org/licenses/old-licenses/gpl-2.0-standalone.html"],
	["gpl-2.0-or-later", "GNU General Public License v2.0 or later", "https://www.gnu.org/licenses/old-licenses/gpl-2.0-standalone.html"],
	["gpl-3.0-only", "GNU General Public License v3.0 only", "https://www.gnu.org/licenses/gpl-3.0-standalone.html"],
	["gpl-3.0-or-later", "GNU General Public License v3.0 or later", "https://www.gnu.org/licenses/gpl-3.0-standalone.html"],
	["lgpl-2.1-only", "GNU Lesser General Public License v2.1 only", "https://www.gnu.org/licenses/old-licenses/lgpl-2.1-standalone.html"],
	["lgpl-2.1-or-later", "GNU Lesser General Public License v2.1 or later", "https://www.gnu.org/licenses/old-licenses/lgpl-2.1-standalone.html"],
	["lgpl-3.0-only", "GNU Lesser General Public License v3.0 only", "https://www.gnu.org/licenses/lgpl-3.0-standalone.html"],
	["lgpl-3.0-or-later", "GNU Lesser General Public License v3.0 or later", "https://www.gnu.org/licenses/lgpl-3.0-standalone.html"],
	["lgpl-2.0-only", "GNU Library General Public License v2 only", "https://www.gnu.org/licenses/old-licenses/lgpl-2.0-standalone.html"],
	["lgpl-2.0-or-later", "GNU Library General Public License v2 or later", "https://www.gnu.org/licenses/old-licenses/lgpl-2.0-standalone.html"],
	["gnuplot", "gnuplot License", "https://fedoraproject.org/wiki/Licensing/Gnuplot"],
	["glwtpl", "Good Luck With That Public License", "https://github.com/me-shaon/GLWTPL/commit/da5f6bc734095efbacb442c0b31e33a65b9d6e85"],
	["gsoap-1.3b", "gSOAP Public License v1.3b", "http://www.cs.fsu.edu/~engelen/license.html"],
	["haskellreport", "Haskell Language Report License", "https://fedoraproject.org/wiki/Licensing/Haskell_Language_Report_License"],
	["hesa-withrights", "Higher Education Statistics Agency Copyright with data.gov.uk rights", ""],
	["hippocratic-2.1", "Hippocratic License 2.1", "https://firstdonoharm.dev/version/2/1/license.html"],
	["hpnd", "Historical Permission Notice and Disclaimer", "https://opensource.org/licenses/HPND"],
	["hpnd-sell-variant", "Historical Permission Notice and Disclaimer - sell variant", "https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/net/sunrpc/auth_gss/gss_generic_token.c?h=v4.19"],
	["htmltidy", "HTML Tidy License", "https://github.com/htacg/tidy-html5/blob/next/README/LICENSE.md"],
	["ibm-pibs", "IBM PowerPC Initialization and Boot Software", "http://git.denx.de/?p=u-boot.git;a=blob;f=arch/powerpc/cpu/ppc4xx/miiphy.c;h=297155fdafa064b955e53e9832de93bfb0cfb85b;hb=9fab4bf4cc077c21e43941866f3f2c196f28670d"],
	["ipl-1.0", "IBM Public License v1.0", "https://opensource.org/licenses/IPL-1.0"],
	["icu", "ICU License", "http://source.icu-project.org/repos/icu/icu/trunk/license.html"],
	["imagemagick", "ImageMagick License", "http://www.imagemagick.org/script/license.php"],
	["imatix", "iMatix Standard Function Library Agreement", "http://legacy.imatix.com/html/sfl/sfl4.htm#license"],
	["imlib2", "Imlib2 License", "http://trac.enlightenment.org/e/browser/trunk/imlib2/COPYING"],
	["ijg", "Independent JPEG Group License", "http://dev.w3.org/cvsweb/Amaya/libjpeg/Attic/README?rev=1.2"],
	["info-zip", "Info-ZIP License", "http://www.info-zip.org/license.html"],
	["intel-acpi", "Intel ACPI Software License Agreement", "https://fedoraproject.org/wiki/Licensing/Intel_ACPI_Software_License_Agreement"],
	["intel", "Intel Open Source License", "https://opensource.org/licenses/Intel"],
	["interbase-1.0", "Interbase Public License v1.0", "https://web.archive.org/web/20060319014854/http://info.borland.com/devsupport/interbase/opensource/IPL.html"],
	["ipa", "IPA Font License", "https://opensource.org/licenses/IPA"],
	["isc", "ISC License", "https://www.isc.org/downloads/software-support-policy/isc-license/"],
	["jabber-osl", "Jabber Open Source License", ""],
	["jpnic", "Japan Network Information Center License", "https://gitlab.isc.org/isc-projects/bind9/blob/master/COPYRIGHT#L366"],
	["jasper-2.0", "JasPer License", "http://www.ece.uvic.ca/~mdadams/jasper/LICENSE"],
	["user-jsim", "JSIM Software License", "http://www.physiome.org/jsim/download/license.html"],
	["json", "JSON License", "http://www.json.org/license.html"],
	["lppl-1.0", "LaTeX Project Public License v1.0", "http://www.latex-project.org/lppl/lppl-1-0.txt"],
	["lppl-1.1", "LaTeX Project Public License v1.1", "http://www.latex-project.org/lppl/lppl-1-1.txt"],
	["lppl-1.2", "LaTeX Project Public License v1.2", "http://www.latex-project.org/lppl/lppl-1-2.txt"],
	["lppl-1.3a", "LaTeX Project Public License v1.3a", "http://www.latex-project.org/lppl/lppl-1-3a.txt"],
	["lppl-1.3c", "LaTeX Project Public License v1.3c", "http://www.latex-project.org/lppl/lppl-1-3c.txt"],
	["latex2e", "Latex2e License", "https://fedoraproject.org/wiki/Licensing/Latex2e"],
	["bsd-3-clause-lbnl", "Lawrence Berkeley National Labs BSD variant license", "https://fedoraproject.org/wiki/Licensing/LBNLBSD"],
	["leptonica", "Leptonica License", "https://fedoraproject.org/wiki/Licensing/Leptonica"],
	["lgpllr", "Lesser General Public License For Linguistic Resources", "http://www-igm.univ-mlv.fr/~unitex/lgpllr.html"],
	["libpng", "libpng License", "http://www.libpng.org/pub/png/src/libpng-LICENSE.txt"],
	["libselinux-1.0", "libselinux public domain notice", "https://github.com/SELinuxProject/selinux/blob/master/libselinux/LICENSE"],
	["libtiff", "libtiff License", "https://fedoraproject.org/wiki/Licensing/libtiff"],
	["lal-1.2", "Licence Art Libre 1.2", "http://artlibre.org/licence/lal/licence-art-libre-12/"],
	["lal-1.3", "Licence Art Libre 1.3", "https://artlibre.org/"],
	["liliq-p-1.1", "Licence Libre du Québec – Permissive version 1.1", "https://forge.gouv.qc.ca/licence/fr/liliq-v1-1/"],
	["liliq-rplus-1.1", "Licence Libre du Québec – Réciprocité forte version 1.1", "https://www.forge.gouv.qc.ca/participez/licence-logicielle/licence-libre-du-quebec-liliq-en-francais/licence-libre-du-quebec-reciprocite-forte-liliq-r-v1-1/"],
	["liliq-r-1.1", "Licence Libre du Québec – Réciprocité version 1.1", "https://www.forge.gouv.qc.ca/participez/licence-logicielle/licence-libre-du-quebec-liliq-en-francais/licence-libre-du-quebec-reciprocite-liliq-r-v1-1/"],
	["notspecified", "License Not Specified", ""],
	["linux-openib", "Linux Kernel Variant of OpenIB.org license", "https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/drivers/infiniband/core/sa.h"],
	["localauth-withrights", "Local Authority Copyright with data.gov.uk rights", ""],
	["lucent-plan9", "Lucent Public License (Plan9)", ""],
	["lpl-1.02", "Lucent Public License v1.02", "http://plan9.bell-labs.com/plan9/license.html"],
	["lpl-1.0", "Lucent Public License Version 1.0", "https://opensource.org/licenses/LPL-1.0"],
	["makeindex", "MakeIndex License", "https://fedoraproject.org/wiki/Licensing/MakeIndex"],
	["mtll", "Matrix Template Library License", "https://fedoraproject.org/wiki/Licensing/Matrix_Template_Library_License"],
	["met-office-cp", "Met Office UK Climate Projections Licence Agreement", "http://www.metoffice.gov.uk/climatechange/science/monitoring/ukcp09/UKCIP08_license_agreement_130709.pdf"],
	["ms-pl", "Microsoft Public License", "http://www.microsoft.com/opensource/licenses.mspx"],
	["ms-rl", "Microsoft Reciprocal License", "http://www.microsoft.com/opensource/licenses.mspx"],
	["mitnfa", "MIT +no-false-attribs license", "https://fedoraproject.org/wiki/Licensing/MITNFA"],
	["mit", "MIT License", "https://opensource.org/licenses/MIT"],
	["mit-0", "MIT No Attribution", "https://github.com/aws/mit-0"],
	["mit-open-group", "MIT Open Group variant", "https://gitlab.freedesktop.org/xorg/app/iceauth/-/blob/master/COPYING"],
	["mitre", "MITRE Collaborative Virtual Workspace License (CVW License)", ""],
	["motosoto", "Motosoto License", "https://opensource.org/licenses/Motosoto"],
	["mpl-1.0", "Mozilla Public License 1.0", "http://www.mozilla.org/MPL/MPL-1.0.html"],
	["mpl-1.1", "Mozilla Public License 1.1", "http://www.mozilla.org/MPL/MPL-1.1.html"],
	["mpl-2.0", "Mozilla Public License 2.0", "http://www.mozilla.org/MPL/2.0/"],
	["mpl-2.0-no-copyleft-exception", "Mozilla Public License 2.0 (no copyleft exception)", "http://www.mozilla.org/MPL/2.0/"],
	["mpich2", "mpich2 License", "https://fedoraproject.org/wiki/Licensing/MIT"],
	["mulanpsl-1.0", "Mulan Permissive Software License, Version 1", "https://license.coscl.org.cn/MulanPSL/"],
	["mulanpsl-2.0", "Mulan Permissive Software License, Version 2", "https://license.coscl.org.cn/MulanPSL2/"],
	["multics", "Multics License", "https://opensource.org/licenses/Multics"],
	["mup", "Mup License", "https://fedoraproject.org/wiki/Licensing/Mup"],
	["nasa-1.3", "NASA Open Source Agreement 1.3", "http://ti.arc.nasa.gov/opensource/nosa/"],
	["naumen", "Naumen Public License", "https://opensource.org/licenses/Naumen"],
	["nbpl-1.0", "Net Boolean Public License v1", "http://www.openldap.org/devel/gitweb.cgi?p=openldap.git;a=blob;f=LICENSE;hb=37b4b3f6cc4bf34e1d3dec61e69914b9819d8894"],
	["net-snmp", "Net-SNMP License", "http://net-snmp.sourceforge.net/about/license.html"],
	["netcdf", "NetCDF license", "http://www.unidata.ucar.edu/software/netcdf/copyright.html"],
	["ngpl", "Nethack General Public License", "https://opensource.org/licenses/NGPL"],
	["nosl", "Netizen Open Source License", "http://bits.netizen.com.au/licenses/NOSL/nosl.txt"],
	["npl-1.0", "Netscape Public License v1.0", "http://www.mozilla.org/MPL/NPL/1.0/"],
	["npl-1.1", "Netscape Public License v1.1", "http://www.mozilla.org/MPL/NPL/1.1/"],
	["newsletr", "Newsletr License", "https://fedoraproject.org/wiki/Licensing/Newsletr"],
	["nist-pd", "NIST Public Domain Notice", "https://github.com/tcheneau/simpleRPL/blob/e645e69e38dd4e3ccfeceb2db8cba05b7c2e0cd3/LICENSE.txt"],
	["nist-pd-fallback", "NIST Public Domain Notice with license fallback", "https://github.com/usnistgov/jsip/blob/59700e6926cbe96c5cdae897d9a7d2656b42abe3/LICENSE"],
	["geo-no-fee-unrestricted", "No Fee Unrestricted Use License Agreement For Government Geographic Data (Canada)", "http://www4.agr.gc.ca/AAFC-AAC/display-afficher.do?id=1226945498401&lang=eng"],
	["nlpl", "No Limit Public License", "https://fedoraproject.org/wiki/Licensing/NLPL"],
	["nokia", "Nokia Open Source License", "https://opensource.org/licenses/nokia"],
	["ncgl-uk-2.0", "Non-Commercial Government Licence", "https://www.nationalarchives.gov.uk/doc/non-commercial-government-licence/version/2/"],
	["nposl-3.0", "Non-Profit Open Software License 3.0", "https://opensource.org/licenses/NOSL3.0"],
	["nlod-1.0", "Norwegian Licence for Open Government Data", "http://data.norge.no/nlod/en/1.0"],
	["noweb", "Noweb License", "https://fedoraproject.org/wiki/Licensing/Noweb"],
	["nrl", "NRL License", "http://web.mit.edu/network/isakmp/nrllicense.html"],
	["ntp", "NTP License", "https://opensource.org/licenses/NTP"],
	["ntp-0", "NTP No Attribution", "https://github.com/tytso/e2fsprogs/blob/master/lib/et/et_name.c"],
	["oclc-2.0", "OCLC Research Public License 2.0", "http://www.oclc.org/research/activities/software/license/v2final.htm"],
	["odbl-1.0", "ODC Open Database License v1.0", "http://www.opendatacommons.org/licenses/odbl/1.0/"],
	["pddl-1.0", "ODC Public Domain Dedication & License 1.0", "http://opendatacommons.org/licenses/pddl/1.0/"],
	["ogc-1.0", "OGC Software License, Version 1.0", "https://www.ogc.org/ogc/software/1.0"],
	["occt-pl", "Open CASCADE Technology Public License", "http://www.opencascade.com/content/occt-public-license"],
	["odc-by-1.0", "Open Data Commons Attribution License v1.0", "https://opendatacommons.org/licenses/by/1.0/"],
	["ogl-canada-2.0", "Open Government Licence - Canada", "https://open.canada.ca/en/open-government-licence-canada"],
	["ogl-uk-1.0", "Open Government Licence v1.0", "http://www.nationalarchives.gov.uk/doc/open-government-licence/version/1/"],
	["ogl-uk-2.0", "Open Government Licence v2.0", "http://www.nationalarchives.gov.uk/doc/open-government-licence/version/2/"],
	["ogl-uk-3.0", "Open Government Licence v3.0", "http://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/"],
	["ogtsl", "Open Group Test Suite License", "http://www.opengroup.org/testing/downloads/The_Open_Group_TSL.txt"],
	["oldap-2.2.2", "Open LDAP Public License 2.2.2", "http://www.openldap.org/devel/gitweb.cgi?p=openldap.git;a=blob;f=LICENSE;hb=df2cc1e21eb7c160695f5b7cffd6296c151ba188"],
	["oldap-1.1", "Open LDAP Public License v1.1", "http://www.openldap.org/devel/gitweb.cgi?p=openldap.git;a=blob;f=LICENSE;hb=806557a5ad59804ef3a44d5abfbe91d706b0791f"],
	["oldap-1.2", "Open LDAP Public License v1.2", "http://www.openldap.org/devel/gitweb.cgi?p=openldap.git;a=blob;f=LICENSE;hb=42b0383c50c299977b5893ee695cf4e486fb0dc7"],
	["oldap-1.3", "Open LDAP Public License v1.3", "http://www.openldap.org/devel/gitweb.cgi?p=openldap.git;a=blob;f=LICENSE;hb=e5f8117f0ce088d0bd7a8e18ddf37eaa40eb09b1"],
	["oldap-1.4", "Open LDAP Public License v1.4", "http://www.openldap.org/devel/gitweb.cgi?p=openldap.git;a=blob;f=LICENSE;hb=c9f95c2f3f2ffb5e0ae55fe7388af75547660941"],
	["oldap-2.0", "Open LDAP Public License v2.0 (or possibly 2.0A and 2.0B)", "http://www.openldap.org/devel/gitweb.cgi?p=openldap.git;a=blob;f=LICENSE;hb=cbf50f4e1185a21abd4c0a54d3f4341fe28f36ea"],
	["oldap-2.0.1", "Open LDAP Public License v2.0.1", "http://www.openldap.org/devel/gitweb.cgi?p=openldap.git;a=blob;f=LICENSE;hb=b6d68acd14e51ca3aab4428bf26522aa74873f0e"],
	["oldap-2.1", "Open LDAP Public License v2.1", "http://www.openldap.org/devel/gitweb.cgi?p=openldap.git;a=blob;f=LICENSE;hb=b0d176738e96a0d3b9f85cb51e140a86f21be715"],
	["oldap-2.2", "Open LDAP Public License v2.2", "http://www.openldap.org/devel/gitweb.cgi?p=openldap.git;a=blob;f=LICENSE;hb=470b0c18ec67621c85881b2733057fecf4a1acc3"],
	["oldap-2.2.1", "Open LDAP Public License v2.2.1", "http://www.openldap.org/devel/gitweb.cgi?p=openldap.git;a=blob;f=LICENSE;hb=4bc786f34b50aa301be6f5600f58a980070f481e"],
	["oldap-2.3", "Open LDAP Public License v2.3", "http://www.openldap.org/devel/gitweb.cgi?p=openldap.git;a=blob;f=LICENSE;hb=d32cf54a32d581ab475d23c810b0a7fbaf8d63c3"],
	["oldap-2.4", "Open LDAP Public License v2.4", "http://www.openldap.org/devel/gitweb.cgi?p=openldap.git;a=blob;f=LICENSE;hb=cd1284c4a91a8a380d904eee68d1583f989ed386"],
	["oldap-2.5", "Open LDAP Public License v2.5", "http://www.openldap.org/devel/gitweb.cgi?p=openldap.git;a=blob;f=LICENSE;hb=6852b9d90022e8593c98205413380536b1b5a7cf"],
	["oldap-2.6", "Open LDAP Public License v2.6", "http://www.openldap.org/devel/gitweb.cgi?p=openldap.git;a=blob;f=LICENSE;hb=1cae062821881f41b73012ba816434897abf4205"],
	["oldap-2.7", "Open LDAP Public License v2.7", "http://www.openldap.org/devel/gitweb.cgi?p=openldap.git;a=blob;f=LICENSE;hb=47c2415c1df81556eeb39be6cad458ef87c534a2"],
	["oldap-2.8", "Open LDAP Public License v2.8", "http://www.openldap.org/software/release/license.html"],
	["oml", "Open Market License", "https://fedoraproject.org/wiki/Licensing/Open_Market_License"],
	["opl-1.0", "Open Public License v1.0", "http://old.koalateam.com/jackaroo/OPL_1_0.TXT"],
	["osl-1.0", "Open Software License 1.0", "https://opensource.org/licenses/OSL-1.0"],
	["osl-1.1", "Open Software License 1.1", "https://fedoraproject.org/wiki/Licensing/OSL1.1"],
	["osl-2.0", "Open Software License 2.0", "http://web.archive.org/web/20041020171434/http://www.rosenlaw.com/osl2.0.html"],
	["osl-2.1", "Open Software License 2.1", "http://web.archive.org/web/20050212003940/http://www.rosenlaw.com/osl21.htm"],
	["osl-3.0", "Open Software License 3.0", "https://web.archive.org/web/20120101081418/http://rosenlaw.com:80/OSL3.0.htm"],
	["o-uda-1.0", "Open Use of Data Agreement v1.0", "https://github.com/microsoft/Open-Use-of-Data-Agreement/blob/v1.0/O-UDA-1.0.md"],
	["openssl", "OpenSSL License", "http://www.openssl.org/source/license.html"],
	["oset-pl-2.1", "OSET Public License version 2.1", "http://www.osetfoundation.org/public-license"],
	["other-at", "Other (Attribution)", ""],
	["other-nc", "Other (Non-Commercial)", ""],
	["other-closed", "Other (Not Open)", ""],
	["other-open", "Other (Open)", ""],
	["other-pd", "Other (Public Domain)", ""],
	["php-3.0", "PHP License v3.0", "http://www.php.net/license/3_0.txt"],
	["php-3.01", "PHP License v3.01", "http://www.php.net/license/3_01.txt"],
	["plexus", "Plexus Classworlds License", "https://fedoraproject.org/wiki/Licensing/Plexus_Classworlds_License"],
	["libpng-2.0", "PNG Reference Library version 2", "http://www.libpng.org/pub/png/src/libpng-LICENSE.txt"],
	["polyform-noncommercial-1.0.0", "PolyForm Noncommercial License 1.0.0", "https://polyformproject.org/licenses/noncommercial/1.0.0"],
	["polyform-small-business-1.0.0", "PolyForm Small Business License 1.0.0", "https://polyformproject.org/licenses/small-business/1.0.0"],
	["postgresql", "PostgreSQL License", "http://www.postgresql.org/about/licence"],
	["psfrag", "psfrag License", "https://fedoraproject.org/wiki/Licensing/psfrag"],
	["psutils", "psutils License", "https://fedoraproject.org/wiki/Licensing/psutils"],
	["python-2.0", "Python License 2.0", "https://opensource.org/licenses/Python-2.0"],
	["psf-2.0", "Python Software Foundation License 2.0", "https://opensource.org/licenses/Python-2.0"],
	["qpl-1.0", "Q Public License 1.0", "http://doc.qt.nokia.com/3.3/license.html"],
	["qhull", "Qhull License", "https://fedoraproject.org/wiki/Licensing/Qhull"],
	["qtpl", "Qt Public License (QPL)", "http://www.opensource.org/licenses/qtpl.php"],
	["rdisc", "Rdisc License", "https://fedoraproject.org/wiki/Licensing/Rdisc_License"],
	["rpsl-1.0", "RealNetworks Public Source License v1.0", "https://helixcommunity.org/content/rpsl"],
	["rpl-1.1", "Reciprocal Public License 1.1", "https://opensource.org/licenses/RPL-1.1"],
	["rpl-1.5", "Reciprocal Public License 1.5", "https://opensource.org/licenses/RPL-1.5"],
	["rhecos-1.1", "Red Hat eCos Public License v1.1", "http://ecos.sourceware.org/old-license.html"],
	["rscpl", "Ricoh Source Code Public License", "http://wayback.archive.org/web/20060715140826/http://www.risource.org/RPL/RPL-1.0A.shtml"],
	["rsa-md", "RSA Message-Digest License", "http://www.faqs.org/rfcs/rfc1321.html"],
	["ruby", "Ruby License", "http://www.ruby-lang.org/en/LICENSE.txt"],
	["sax-pd", "Sax Public Domain Notice", "http://www.saxproject.org/copying.html"],
	["saxpath", "Saxpath License", "https://fedoraproject.org/wiki/Licensing/Saxpath_License"],
	["scea", "SCEA Shared Source License", "http://research.scea.com/scea_shared_source_license.html"],
	["swl", "Scheme Widget Library (SWL) Software License Agreement", "https://fedoraproject.org/wiki/Licensing/SWL"],
	["smppl", "Secure Messaging Protocol Public License", "https://github.com/dcblake/SMP/blob/master/Documentation/License.txt"],
	["sendmail", "Sendmail License", "http://www.sendmail.com/pdfs/open_source/sendmail_license.pdf"],
	["sendmail-8.23", "Sendmail License 8.23", "https://www.proofpoint.com/sites/default/files/sendmail-license.pdf"],
	["sspl-1.0", "Server Side Public License, v 1", "https://www.mongodb.com/licensing/server-side-public-license"],
	["sgi-b-1.0", "SGI Free Software License B v1.0", "http://oss.sgi.com/projects/FreeB/SGIFreeSWLicB.1.0.html"],
	["sgi-b-1.1", "SGI Free Software License B v1.1", "http://oss.sgi.com/projects/FreeB/"],
	["sgi-b-2.0", "SGI Free Software License B v2.0", "http://oss.sgi.com/projects/FreeB/SGIFreeSWLicB.2.0.pdf"],
	["ofl-1.0", "SIL Open Font License 1.0", "http://scripts.sil.org/cms/scripts/page.php?item_id=OFL10_web"],
	["ofl-1.0-no-rfn", "SIL Open Font License 1.0 with no Reserved Font Name", "http://scripts.sil.org/cms/scripts/page.php?item_id=OFL10_web"],
	["ofl-1.0-rfn", "SIL Open Font License 1.0 with Reserved Font Name", "http://scripts.sil.org/cms/scripts/page.php?item_id=OFL10_web"],
	["ofl-1.1", "SIL Open Font License 1.1", "http://scripts.sil.org/cms/scripts/page.php?item_id=OFL_web"],
	["ofl-1.1-no-rfn", "SIL Open Font License 1.1 with no Reserved Font Name", "http://scripts.sil.org/cms/scripts/page.php?item_id=OFL_web"],
	["ofl-1.1-rfn", "SIL Open Font License 1.1 with Reserved Font Name", "http://scripts.sil.org/cms/scripts/page.php?item_id=OFL_web"],
	["simpl-2.0", "Simple Public License 2.0", "https://opensource.org/licenses/SimPL-2.0"],
	["sleepycat", "Sleepycat License", "https://opensource.org/licenses/Sleepycat"],
	["snia", "SNIA Public License 1.1", "https://fedoraproject.org/wiki/Licensing/SNIA_Public_License"],
	["shl-0.5", "Solderpad Hardware License v0.5", "https://solderpad.org/licenses/SHL-0.5/"],
	["shl-0.51", "Solderpad Hardware License, Version 0.51", "https://solderpad.org/licenses/SHL-0.51/"],
	["spencer-86", "Spencer License 86", "https://fedoraproject.org/wiki/Licensing/Henry_Spencer_Reg-Ex_Library_License"],
	["spencer-94", "Spencer License 94", "https://fedoraproject.org/wiki/Licensing/Henry_Spencer_Reg-Ex_Library_License"],
	["spencer-99", "Spencer License 99", "http://www.opensource.apple.com/source/tcl/tcl-5/tcl/generic/regfronts.c"],
	["blessing", "SQLite Blessing", "https://www.sqlite.org/src/artifact/e33a4df7e32d742a?ln=4-9"],
	["ssh-openssh", "SSH OpenSSH license", "https://github.com/openssh/openssh-portable/blob/1b11ea7c58cd5c59838b5fa574cd456d6047b2d4/LICENCE#L10"],
	["ssh-short", "SSH short notice", "https://github.com/openssh/openssh-portable/blob/1b11ea7c58cd5c59838b5fa574cd456d6047b2d4/pathnames.h"],
	["smlnj", "Standard ML of New Jersey License", "https://www.smlnj.org/license.html"],
	["dli-model-use", "Statistics Canada: Data Liberation Initiative (DLI) - Model Data Use Licence", ""],
	["sugarcrm-1.1.3", "SugarCRM Public License v1.1.3", "http://www.sugarcrm.com/crm/SPL"],
	["sissl", "Sun Industry Standards Source License v1.1", "http://www.openoffice.org/licenses/sissl_license.html"],
	["sissl-1.2", "Sun Industry Standards Source License v1.2", "http://gridscheduler.sourceforge.net/Gridengine_SISSL_license.html"],
	["spl-1.0", "Sun Public License v1.0", "https://opensource.org/licenses/SPL-1.0"],
	["watcom-1.0", "Sybase Open Watcom Public License 1.0", "https://opensource.org/licenses/Watcom-1.0"],
	["tapr-ohl-1.0", "TAPR Open Hardware License v1.0", "https://www.tapr.org/OHL"],
	["tcl", "TCL/TK License", "http://www.tcl.tk/software/tcltk/license.html"],
	["tcp-wrappers", "TCP Wrappers License", "http://rc.quest.com/topics/openssh/license.php#tcpwrappers"],
	["tu-berlin-1.0", "Technische Universitaet Berlin License 1.0", "https://github.com/swh/ladspa/blob/7bf6f3799fdba70fda297c2d8fd9f526803d9680/gsm/COPYRIGHT"],
	["tu-berlin-2.0", "Technische Universitaet Berlin License 2.0", "https://github.com/CorsixTH/deps/blob/fd339a9f526d1d9c9f01ccf39e438a015da50035/licences/libgsm.txt"],
	["miros", "The MirOS Licence", "https://opensource.org/licenses/MirOS"],
	["parity-6.0.0", "The Parity Public License 6.0.0", "https://paritylicense.com/versions/6.0.0.html"],
	["parity-7.0.0", "The Parity Public License 7.0.0", "https://paritylicense.com/versions/7.0.0.html"],
	["unlicense", "The Unlicense", "https://unlicense.org/"],
	["tmate", "TMate Open Source License", "http://svnkit.com/license.html"],
	["torque-1.1", "TORQUE v2.5+ Software License v1.1", "https://fedoraproject.org/wiki/Licensing/TORQUEv1.1"],
	["tosl", "Trusster Open Source License", "https://fedoraproject.org/wiki/Licensing/TOSL"],
	["ukclickusepsi", "UK Click Use PSI", ""],
	["ukcrown", "UK Crown Copyright", ""],
	["ukcrown-withrights", "UK Crown Copyright with data.gov.uk rights", ""],
	["ukpsi", "UK PSI Public Sector Information", "http://www.opendefinition.org/licenses/ukpsi"],
	["unicode-dfs-2015", "Unicode License Agreement - Data Files and Software (2015)", "https://web.archive.org/web/20151224134844/http://unicode.org/copyright.html"],
	["unicode-dfs-2016", "Unicode License Agreement - Data Files and Software (2016)", "http://www.unicode.org/copyright.html"],
	["unicode-tou", "Unicode Terms of Use", "http://www.unicode.org/copyright.html"],
	["upl-1.0", "Universal Permissive License v1.0", "https://opensource.org/licenses/UPL"],
	["ncsa", "University of Illinois/NCSA Open Source License", "http://otm.illinois.edu/uiuc_openSource"],
	["ucl-1.0", "Upstream Compatibility License v1.0", "https://opensource.org/licenses/UCL-1.0"],
	["vim", "Vim License", "http://vimdoc.sourceforge.net/htmldoc/uganda.html"],
	["vostrom", "VOSTROM Public License for Open Source", "https://fedoraproject.org/wiki/Licensing/VOSTROM"],
	["vsl-1.0", "Vovida Software License v1.0", "https://opensource.org/licenses/VSL-1.0"],
	["w3c-20150513", "W3C Software Notice and Document License (2015-05-13)", "https://www.w3.org/Consortium/Legal/2015/copyright-software-and-document"],
	["w3c-19980720", "W3C Software Notice and License (1998-07-20)", "http://www.w3.org/Consortium/Legal/copyright-software-19980720.html"],
	["w3c", "W3C Software Notice and License (2002-12-31)", "http://www.w3.org/Consortium/Legal/2002/copyright-software-20021231.html"],
	["wsuipa", "Wsuipa License", "https://fedoraproject.org/wiki/Licensing/Wsuipa"],
	["wxwindows", "wxWindows Library License", "http://www.opensource.org/licenses/wxwindows.php"],
	["xnet", "X.Net License", "https://opensource.org/licenses/Xnet"],
	["x11", "X11 License", "http://www.xfree86.org/3.3.6/COPYRIGHT2.html#3"],
	["xerox", "Xerox License", "https://fedoraproject.org/wiki/Licensing/Xerox"],
	["xfree86-1.1", "XFree86 License 1.1", "http://www.xfree86.org/current/LICENSE4.html"],
	["xinetd", "xinetd License", "https://fedoraproject.org/wiki/Licensing/Xinetd_License"],
	["xpp", "XPP License", "https://fedoraproject.org/wiki/Licensing/xpp"],
	["xskat", "XSkat License", "https://fedoraproject.org/wiki/Licensing/XSkat_License"],
	["ypl-1.0", "Yahoo! Public License v1.0", "http://www.zimbra.com/license/yahoo_public_license_1.0.html"],
	["ypl-1.1", "Yahoo! Public License v1.1", "http://www.zimbra.com/license/yahoo_public_license_1.1.html"],
	["zed", "Zed License", "https://fedoraproject.org/wiki/Licensing/Zed"],
	["zend-2.0", "Zend License v2.0", "https://web.archive.org/web/20130517195954/http://www.zend.com/license/2_00.txt"],
	["zimbra-1.3", "Zimbra Public License v1.3", "http://web.archive.org/web/20100302225219/http://www.zimbra.com/license/zimbra-public-license-1-3.html"],
	["zimbra-1.4", "Zimbra Public License v1.4", "http://www.zimbra.com/legal/zimbra-public-license-1-4"],
	["zlib", "zlib License", "http://www.zlib.net/zlib_license.html"],
	["zlib-acknowledgement", "zlib/libpng License with Acknowledgement", "https://fedoraproject.org/wiki/Licensing/ZlibWithAcknowledgement"],
	["zpl-1.1", "Zope Public License 1.1", "http://old.zope.org/Resources/License/ZPL-1.1"],
	["zpl-2.0", "Zope Public License 2.0", "http://old.zope.org/Resources/License/ZPL-2.0"],
	["zpl-2.1", "Zope Public License 2.1", "http://old.zope.org/Resources/ZPL/"],
];

/** The licences most reports and communities use, offered first. */
export const COMMON_ZENODO_LICENCES = ["cc-by-4.0", "cc-by-sa-4.0", "cc-by-nc-4.0", "cc-by-nd-4.0", "cc-by-nc-sa-4.0", "cc-by-nc-nd-4.0", "cc0-1.0"] as const;

const IDS = new Set(ZENODO_LICENCES.map(([id]) => id));

/** Whether Zenodo takes this licence id. */
export const isZenodoLicence = (id: string) => IDS.has(id);

/** A licence's title by its id, or the id itself for one Zenodo doesn't have. */
export const zenodoLicenceTitle = (id: string) => ZENODO_LICENCES.find(([known]) => known === id)?.[1] ?? id;

/** Where a record's licence terms are read: Zenodo's link for one of its licences, or the link a custom one was given. */
export const licenceTermsUrl = (licence: RecordLicence) => (licence.kind === "custom" ? licence.url : ZENODO_LICENCES.find(([known]) => known === licence.id)?.[2] || null);

// A Creative Commons link or short name, with its version and what follows it: a ported licence's jurisdiction
// ("/3.0/igo/", "CC BY 3.0 US"), or a word that names none ("/legalcode", "International").
const CC_URL = /creativecommons\.org\/licenses\/(by(?:-(?:nc|nd|sa))*)\/(\d\.\d)(?:\/([a-z.-]+))?/u;
// In a name, a jurisdiction is a country code or IGO; a common two-letter word after it names none ("CC BY 4.0 or later").
const CC_NAME = /\bcc[\s-]?(by(?:[\s-](?:nc|nd|sa))*)[\s-]+(\d\.\d)(?:[\s-](igo|(?!(?:an|as|by|in|is|it|of|on|or|to)\b)[a-z]{2})\b)?/u;
const CC_ZERO = /\bcc0\b|creativecommons\.org\/publicdomain\/zero\/1\.0/u;
// What can follow a version without naming a jurisdiction.
const NOT_A_PLACE = /^(?:legalcode.*|deed.*|international|unported|generic|licen[cs]e)$/u;
// Longest first, so a title holding another ("… 2.0 (no copyleft exception)" holds "… 2.0") finds the one it names.
const BY_TITLE = [...ZENODO_LICENCES].sort(([, a], [, b]) => b.length - a.length);

/** The Zenodo id of a Creative Commons licence, in its jurisdiction when it names one; null when Zenodo lacks it. */
function creativeCommons([, terms, version, after]: RegExpExecArray) {
	const place = after && !NOT_A_PLACE.test(after) ? after : null;
	const id = [`cc-${terms!.replace(/\s/gu, "-")}-${version}`, place].filter(Boolean).join("-");
	return isZenodoLicence(id) ? id : null;
}

/**
 * The licence a record's rights statement names, when it names one Zenodo takes: a Creative Commons licence by its
 * link or short name with its version ("CC BY-NC 4.0"), or any licence by its full title, or "All rights reserved" alone, which is Zenodo's closed licence. Null when it
 * names none, or one without its version or in a jurisdiction Zenodo doesn't list, which is left for a person to pick.
 */
export function licenceFromRights(rights: string | null | undefined): string | null {
	if (rights == null || rights === "") return null;
	const text = collapseWhitespace(rights.toLowerCase());
	if (CC_ZERO.test(text)) return "cc0-1.0";
	const cc = CC_URL.exec(text) ?? CC_NAME.exec(text);
	if (cc) return creativeCommons(cc);
	const titled = BY_TITLE.find(([, title]) => text.includes(title.toLowerCase()))?.[0];
	if (titled) return titled;
	// Every right kept, and no licence named: Zenodo's closed licence, so its files stay with readers here or editors.
	return /\ball rights reserved\b/u.test(text) ? "other-closed" : null;
}

/** A Creative Commons licence's short name, as people write it ("CC BY-NC 4.0"); null for other licences. */
export function licenceShortName(id: string) {
	if (id === "cc0-1.0") return "CC0 1.0";
	const cc = /^cc-(by(?:-(?:nc|nd|sa))*)-(\d\.\d)$/u.exec(id);
	return cc ? `CC ${cc[1]!.toUpperCase()} ${cc[2]}` : null;
}

/**
 * A record's licence: one of Zenodo's by its id, or another by its title and the web address of its terms. It goes
 * with the record's DOI to Zenodo and Crossref. Only records made in the community, which can get a DOI, hold one.
 */
export const recordLicenceSchema = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("zenodo"), id: z.string().refine(isZenodoLicence, "Zenodo doesn't take this licence") }).strict(),
	z
		.object({
			kind: z.literal("custom"),
			title: z.string().trim().max(200),
			url: z.string().trim().max(2048),
			/** Whether it lets anyone read and share the work: a licence of its own says so itself. One saved before it said
			 * (in a record, a draft or a review) had its files public, so it is open. */
			open: z.boolean().default(true),
		})
		.strict(),
]);
export type RecordLicence = z.infer<typeof recordLicenceSchema>;

// Most imported records have neither setting. Absence is valid and needs no schema error.
export const readRecordLicence = (value: unknown) => value == null ? null : recordLicenceSchema.safeParse(value).data ?? null;

/** Whether a licence can go out with a DOI: one of Zenodo's, or another with both its title and a web link. */
export function licenceComplete(licence: RecordLicence | null | undefined): licence is RecordLicence {
	if (!licence) return false;
	return licence.kind === "zenodo" || (Boolean(licence.title) && /^https?:\/\//u.test(licence.url) && URL.canParse(licence.url));
}

/** A record's saved licence as its DOI carries it: only a whole one, so a half-written custom licence never shows. */
export const completeRecordLicence = (value: unknown) => {
	const licence = readRecordLicence(value);
	return licence && licenceComplete(licence) ? licence : null;
};

/** A licence as one line: its short name where it has one, else its title. */
export function licenceLabel(licence: RecordLicence) {
	return licence.kind === "custom" ? licence.title : (licenceShortName(licence.id) ?? zenodoLicenceTitle(licence.id));
}

/** What a deposit sends for a licence: Zenodo's id, or the custom licence's title and link. */
/** What each Creative Commons licence lets people do, whatever its version. */
const CREATIVE_COMMONS: Readonly<Record<string, string>> = {
	by: "Anyone may share and adapt it, crediting its authors.",
	"by-sa": "Anyone may share and adapt it, crediting its authors, under this same licence.",
	"by-nc": "Anyone may share and adapt it, crediting its authors, but not commercially.",
	"by-nd": "Anyone may share it unchanged, crediting its authors.",
	"by-nc-sa": "Anyone may share and adapt it, crediting its authors, not commercially and under this same licence.",
	"by-nc-nd": "Anyone may share it unchanged, crediting its authors, but not commercially.",
};

/**
 * What a licence lets people do, in a line: from its parts for a Creative Commons licence (the words Openscholar's
 * report licences use), a line of its own for Zenodo's general licences, and for any other licence whether it is open.
 */
export function licenceDescription(licence: RecordLicence): string {
	if (licence.kind === "custom") return licence.open ? "Its own terms let anyone read and share it." : "Its own terms keep it from being shared freely.";
	const { id } = licence;
	if (id === "cc0-1.0" || id === "other-pd") return "No rights reserved: anyone may use it for anything.";
	const cc = /^cc-(by(?:-(?:nc|nd|sa))*)-\d\.\d/u.exec(id);
	if (cc) return CREATIVE_COMMONS[cc[1]!] ?? CREATIVE_COMMONS.by!;
	if (id === "other-closed") return "Not open: nobody may share it without asking its rights holder.";
	if (id === "zenodo-freetoread-1.0") return "Free to read for one's own use; sharing it needs its rights holder.";
	if (id === "other-nc") return "Anyone may share it, but not for a commercial purpose.";
	if (id === "other-at") return "Anyone may share it, crediting its authors.";
	return "An open licence: anyone may read and share it under its terms.";
}

/** Zenodo's licences that don't let anyone share the work. Every other licence on its list does. */
const CLOSED = new Set(["other-closed", "zenodo-freetoread-1.0"]);

/** Whether a licence lets anyone read and share the work: what decides who may get its files. */
export const licenceOpen = (licence: RecordLicence) =>
	// A licence of its own saved before it said whether it is open is open, also where it is read as stored, unparsed.
	licence.kind === "custom" ? licence.open !== false : !CLOSED.has(licence.id);

/** A day that exists, written YYYY-MM-DD: 2027-02-30 is refused. */
const calendarDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u, "Expected YYYY-MM-DD").refine((day) => {
	const date = new Date(`${day}T00:00:00Z`);
	return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day;
}, "Expected a day that exists");

/**
 * Who may get a record's files. `open`: anyone, here and on Zenodo. `private`: nobody but the community's editors.
 * `embargo`: nobody until `until`, then anyone. `readers`: the community's readers here, never Zenodo's, for a licence
 * that doesn't let anyone share the work. The record and its DOI stay public in every case.
 */
export const fileAccessSchema = z.discriminatedUnion("mode", [
	// `asDeposited`: a record deposited under a licence that isn't open before its files could be kept, whose files stay
	// public as deposited until an editor chooses otherwise (drizzle/0113_item-file-access.sql).
	z.object({ mode: z.literal("open"), asDeposited: z.literal(true).optional() }).strict(),
	z.object({ mode: z.literal("private") }).strict(),
	z.object({ mode: z.literal("readers") }).strict(),
	z.object({ mode: z.literal("embargo"), until: calendarDay }).strict(),
]);
export type FileAccess = z.infer<typeof fileAccessSchema>;
export const readFileAccess = (value: unknown) => value == null ? null : fileAccessSchema.safeParse(value).data ?? null;

/** What a licence lets its files be: an open one anything but readers-only, one that isn't open private or readers-only. */
export const fileAccessModes = (licence: RecordLicence): readonly FileAccess["mode"][] => (licenceOpen(licence) ? ["open", "private", "embargo"] : ["readers", "private"]);

/**
 * The access a record's files have: the one chosen, when its licence allows it, else the licence's own (open or
 * private). Files public as deposited stay so whatever the licence.
 */
export function fileAccessOf(licence: RecordLicence | null | undefined, chosen: FileAccess | null | undefined): FileAccess {
	if (!licence) return chosen ?? { mode: "open" };
	if (chosen && (fileAccessModes(licence).includes(chosen.mode) || (chosen.mode === "open" && chosen.asDeposited))) return chosen;
	return licenceOpen(licence) ? { mode: "open" } : { mode: "private" };
}

/** The community's default for who gets a new record's files, as a record keeps it: none for anyone, which its licence decides. */
export const defaultFileAccessOf = (mode: "open" | "private" | "readers"): FileAccess | null => (mode === "open" ? null : { mode });

/** Whether readers here can't get the files on `today` (YYYY-MM-DD): kept private, or an embargo not yet over. */
export const filesHiddenOn = (access: FileAccess, today: string) => access.mode === "private" || (access.mode === "embargo" && access.until > today);

/** What a deposit sends for the files' access: nothing when anyone may get them, else restricted, until a day under an embargo. */
export function publicationFileAccess(access: FileAccess): { restricted: true; until?: string } | undefined {
	if (access.mode === "open") return undefined;
	return access.mode === "embargo" ? { restricted: true, until: access.until } : { restricted: true };
}

/** Today in UTC, the day embargoes are counted in. */
export const utcDay = (now: Date = new Date()) => now.toISOString().slice(0, 10);

export function publicationLicence(licence: RecordLicence): { license: string } | { customLicense: { title: string; url: string } } {
	return licence.kind === "zenodo" ? { license: licence.id } : { customLicense: { title: licence.title, url: licence.url } };
}
