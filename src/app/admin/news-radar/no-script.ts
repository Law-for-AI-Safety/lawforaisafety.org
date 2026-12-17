/**
 * The style that shows everything without JavaScript, when the details cannot be opened: the
 * page puts it in a <noscript>, and TriageItem marks what it hides with these attributes.
 */
export const NO_SCRIPT_STYLE =
  "[data-radar-more]{display:flex!important}" +
  "[data-radar-clamp]{display:block!important;-webkit-line-clamp:unset!important;overflow:visible!important}" +
  "[data-radar-toggle]{display:none!important}";
