// Makes an SVG picture safe to keep in an archive: without scripts, event handlers, animations, and
// anything it would load from elsewhere. It keeps the still XHTML that cards hold in foreignObject,
// and pictures embedded in it. The rules are the userscript's, which has the browser parse the XML.
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import type { Document, Element, Node } from '@xmldom/xmldom';

const SVG = 'http://www.w3.org/2000/svg';
const XHTML = 'http://www.w3.org/1999/xhtml';

const SAFE_HTML =
  /^(?:div|span|p|b|em|i|u|strong|s|sub|sup|small|big|pre|code|br|hr|ol|ul|li|dl|dt|dd|time|mark|table|thead|tbody|tfoot|tr|td|th|section|article|header|main|footer|aside|nav|h[1-6]|a|button|img|figure|figcaption|blockquote|style|label|ruby|rt|rp|wbr)$/i;
const BLOCKED_SVG =
  /^(?:script|iframe|object|embed|handler|listener|audio|video|discard|set|animate.*|mpath)$/i;
const BLOCKED_ATTRIBUTE =
  /^on|^(?:base|srcdoc|srcset|formaction|action|target|ping|download|is|autofocus|contenteditable|tabindex)$/;
const SAFE_REFERENCE = /^#[^\s]*$|^data:image\/(?:png|jpeg|gif|webp|avif);base64,[a-z0-9+/]+=*$/i;

/** Whether CSS loads or runs something. */
const isUnsafeStyle = (css: string) =>
  /@import|@namespace|expression\s*\(|javascript\s*:|url\s*\(\s*["']?(?![#'"])/i.test(
    css.replace(/\/\*[\s\S]*?\*\//g, ''),
  );

function parse(xml: string): Document {
  return new DOMParser({
    onError(_level, message) {
      throw new Error(message);
    },
  }).parseFromString(xml, 'image/svg+xml');
}

/** The styles of a style element without what they load, or '' when that is not enough to make them safe. */
function safeStyles(css: string): string {
  const kept = css
    .replace(/@import\b[^;{}]*;/gi, '')
    .replace(/@font-face\s*\{[^{}]*\}/gi, (rule) => (isUnsafeStyle(rule) ? '' : rule));
  return isUnsafeStyle(kept) ? '' : kept;
}

function cleanElement(element: Element): void {
  const tag = element.localName ?? '';
  const allowed =
    element.namespaceURI === SVG
      ? !BLOCKED_SVG.test(tag)
      : element.namespaceURI === XHTML && SAFE_HTML.test(tag);
  if (!allowed) {
    element.parentNode?.removeChild(element);
    return;
  }
  if (tag.toLowerCase() === 'style') {
    element.textContent = safeStyles(element.textContent ?? '');
  }
  for (const attribute of Array.from(element.attributes)) {
    const name = (attribute.localName ?? attribute.name).toLowerCase();
    const value = attribute.value.trim();
    const unsafe =
      BLOCKED_ATTRIBUTE.test(name) ||
      (/^(?:href|src)$/.test(name) ? !SAFE_REFERENCE.test(value) : isUnsafeStyle(value));
    if (unsafe) {
      element.removeAttributeNode(attribute);
    }
  }
}

/** Every node under one, depth first, itself first. */
function nodesOf(node: Node): Array<Node> {
  const nodes = [node];
  for (let child = node.firstChild; child; child = child.nextSibling) {
    nodes.push(...nodesOf(child));
  }
  return nodes;
}

const isElementNode = (node: Node): node is Element => node.nodeType === node.ELEMENT_NODE;

/** The SVG as a picture that stands on its own, or '' when the text is no SVG. */
export function staticSvg(source: string): string {
  let xml = source.replace(/^\uFEFF/, '').trim();
  // Text that was not UTF-8 decodes with this character in it.
  if (!xml.startsWith('<') || xml.includes('\uFFFD') || /<!ENTITY\b|<!DOCTYPE[^>]*\[/i.test(xml)) {
    return '';
  }
  xml = xml
    .replace(/<!DOCTYPE\s+svg\b[^>]*>/i, '')
    .replace(/<\?xml-stylesheet\b[\s\S]*?\?>/gi, '')
    .trim();
  const body = xml.replace(/^(?:(?:<\?xml\s[^?]*\?>|<!--[\s\S]*?-->)\s*)*/, '');
  const tag = /^<svg(?:\s[^>]*)?>/.exec(body)?.[0];
  if (!tag) {
    return '';
  }
  try {
    const root = parse(
      /\sxmlns\s*=/.test(tag) ? body : body.replace(/^<svg/, `<svg xmlns="${SVG}"`),
    ).documentElement;
    if (root?.localName !== 'svg' || root.namespaceURI !== SVG) {
      return '';
    }
    for (const node of nodesOf(root)) {
      if (isElementNode(node)) {
        cleanElement(node);
      } else if (node.nodeType === node.PROCESSING_INSTRUCTION_NODE) {
        node.parentNode?.removeChild(node);
      }
    }
    return new XMLSerializer().serializeToString(root);
  } catch {
    return '';
  }
}
