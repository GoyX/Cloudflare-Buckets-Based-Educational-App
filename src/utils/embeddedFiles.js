/**
 * A file carried inside a document (a PDF attachment, an Office "package" object)
 * is opened according to its name, so that is what it is judged by. Programs,
 * scripts, web pages, archives and files that can carry macros are refused; the
 * rest (print settings, data, pictures, source documents) is harmless.
 */
const DANGEROUS = new Set(
  [
    "exe dll scr com pif cpl sys drv ocx msi msp mst msix msixbundle appx appxbundle apk ipa app dmg pkg deb rpm",
    "bat cmd ps1 psm1 vb vbs vbe js mjs jse wsf wsh wsc sct hta sh bash zsh csh ksh command py pyc pyw pl rb php jar jnlp class",
    "lnk url scf inf reg ins isp msc chm hlp desktop workflow scpt applescript",
    "html htm xhtml xht mht mhtml svg svgz swf xsl xslt",
    // Macro-enabled formats, and the old ones whose macros cannot be checked from here.
    "docm dotm xlsm xltm xlsb xlam xll pptm potm ppsm ppam sldm doc dot xls xlt ppt pot pps accdb accde mdb mde iqy slk",
    "zip rar 7z gz tgz tar bz2 xz cab iso img vhd vhdx",
  ]
    .join(" ")
    .split(" "),
);

const isDangerousName = (name) =>
  // Windows stops a name at a null byte and ignores dots and spaces at its end.
  String(name)
    .split("\0")
    .some((part) => {
      const base = part.split(/[\\/:]/).pop().replace(/[\s.]+$/, "");
      const dot = base.lastIndexOf(".");
      return dot >= 0 && DANGEROUS.has(base.slice(dot + 1).trim().toLowerCase());
    });

/** The name as it may be quoted in an error message. */
const shownName = (name) =>
  [...String(name).split("\0")[0].split(/[\\/]/).pop().replace(/[\p{Cc}\p{Cf}]/gu, "")].slice(-60).join("");

module.exports = { isDangerousName, shownName };
