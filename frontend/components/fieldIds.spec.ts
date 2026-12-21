import { readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { kebabCase } from "lodash-es";
import { parse } from "vue/compiler-sfc";

const FRONTEND = resolve(__dirname, "..");

// The elements whose value Firefox saves with a tab, and the Buefy components that render them.
const FIELD_TAGS = new Set([
  "input",
  "select",
  "textarea",
  "b-autocomplete",
  "b-checkbox",
  "b-checkbox-button",
  "b-colorpicker",
  "b-datepicker",
  "b-input",
  "b-numberinput",
  "b-radio",
  "b-radio-button",
  "b-select",
  "b-switch",
  "b-taginput",
  "b-timepicker",
  "b-upload",
]);

// The compiler's template AST, reduced to what these tests read.
interface TemplateNode {
  type: number;
  tag?: string;
  props?: { type: number; name: string; value?: { content: string }; arg?: { content?: string } }[];
  children?: TemplateNode[];
  loc: { start: { line: number } };
}

interface Element {
  // The kebab-case name of the component whose template holds the element.
  component: string;
  file: string;
  line: number;
  tag: string;
  // Null when the element has no id, and undefined when the id is bound to an expression.
  id: string | null | undefined;
}

const ELEMENT_NODE = 1;
const ATTRIBUTE_NODE = 6;
const DIRECTIVE_NODE = 7;

/**
 * Get the id of an element, as written in the template.
 */
function idOf(node: TemplateNode): string | null | undefined {
  for (const prop of node.props ?? []) {
    if (prop.type === ATTRIBUTE_NODE && prop.name === "id") return prop.value?.content ?? "";
    if (prop.type === DIRECTIVE_NODE && prop.name === "bind" && prop.arg?.content === "id") {
      return undefined;
    }
  }
  return null;
}

/**
 * Get every element of every component template in the frontend, and the components whose root
 * takes the attributes of each use.
 */
function readTemplates(): { elements: Element[]; inheriting: Set<string> } {
  const elements: Element[] = [];
  const inheriting = new Set<string>();
  const files = readdirSync(FRONTEND, { recursive: true, encoding: "utf8" });
  for (const file of files.filter((name) => name.endsWith(".vue"))) {
    const source = readFileSync(join(FRONTEND, file), "utf8");
    const root = parse(source, { filename: file }).descriptor.template?.ast as unknown as
      TemplateNode | undefined;
    if (!root) continue;
    const component = kebabCase(basename(file, ".vue"));
    const roots = (root.children ?? []).filter((node) => node.type === ELEMENT_NODE);
    if (roots.length === 1 && !/inheritAttrs:\s*false/.test(source)) inheriting.add(component);
    const pending = [root];
    for (let node = pending.pop(); node; node = pending.pop()) {
      if (node.type === ELEMENT_NODE && node.tag) {
        const tag = kebabCase(node.tag);
        elements.push({ component, file, line: node.loc.start.line, tag, id: idOf(node) });
      }
      pending.push(...(node.children ?? []));
    }
  }
  return { elements, inheriting };
}

describe("Form fields", () => {
  const { elements, inheriting } = readTemplates();

  it("each have an id, or belong to a component that every use gives an id", () => {
    // Firefox finds a field without an id of its own under the nearest element with an id.
    // The root of a component that holds the field takes the id of each use.
    const problems = elements
      .filter((field) => FIELD_TAGS.has(field.tag) && field.id === null)
      .flatMap((field) => {
        const uses = elements.filter((e) => e.tag === field.component);
        const usesWithoutId = uses.filter((use) => use.id === null);
        if (uses.length > 0 && usesWithoutId.length === 0 && inheriting.has(field.component)) {
          return [];
        }
        const where = `${field.file}:${field.line} <${field.tag}> needs an id`;
        if (usesWithoutId.length === 0 || !inheriting.has(field.component)) return [`${where}.`];
        const places = usesWithoutId.map((use) => `${use.file}:${use.line}`).join(", ");
        return [`${where}, or <${field.component}> needs one at ${places}.`];
      });
    expect(problems).toEqual([]);
  });

  it("never share an id written out in a template", () => {
    // A component that holds a field without an id takes the field's id at each use.
    const holding = new Set(
      elements.filter((e) => FIELD_TAGS.has(e.tag) && e.id === null).map((e) => e.component),
    );
    const fieldIds = elements
      .filter((e) => typeof e.id === "string" && (FIELD_TAGS.has(e.tag) || holding.has(e.tag)))
      .map((e) => e.id);
    const repeated = fieldIds.filter((id, index) => fieldIds.indexOf(id) !== index);
    expect(repeated).toEqual([]);
  });
});
