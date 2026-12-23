import matter from "gray-matter";

/** The one way this application reads a frontmatter block.
 *
 *  A fence may name its own language, and gray-matter ships an engine for
 *  `---js` that hands the block to `eval`. The notes folder is a folder: a file
 *  can arrive in it from a sync, a clone or a hand, and reading one must never
 *  run it. That engine refuses here, so such a file is malformed the way broken
 *  YAML is.
 *
 *  The options object also turns off gray-matter's cache, which otherwise keeps
 *  every distinct input string for the life of the process. */
export function readMatter(raw: string): {
  data: Record<string, unknown>;
  content: string;
} {
  const { data, content } = matter(raw, {
    language: "yaml",
    engines: { javascript: refuseToExecute },
  });
  return { data, content };
}

function refuseToExecute(): never {
  throw new Error("executable frontmatter is not supported");
}
