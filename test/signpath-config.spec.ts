import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const read = (file: string) => fs.readFileSync(path.resolve(process.cwd(), file), "utf8");

describe("SignPath product metadata restrictions", () => {
  it.each([
    [".github/actions/build-sign-windows/windows-signing.xml", 2],
    [".github/actions/build-sign-windows/windows-release-bundles.xml", 3],
  ] as const)("constrains every signed PE file in %s to the build version", (file, count) => {
    const xml = read(file);
    expect(xml).toContain('<parameter name="version" required="true" />');
    const peFiles = [...xml.matchAll(/<pe-file\s[^>]*>/g)].map(([element]) => element);
    expect(peFiles).toHaveLength(count);
    for (const element of peFiles) {
      expect(element).toContain('product-name="TikZ Editor"');
      expect(element).toContain('product-version="${version}"');
    }
    expect(xml).toContain('subject="TikZ Editor"');
    expect(xml).toContain('author="tikz"');
  });

  it("passes the validated build version to every signing request, without hardcoding it", () => {
    const action = read(".github/actions/build-sign-windows/action.yml");
    expect(action).toContain('id: metadata');
    expect(action).toContain('$version = [string]$config.version');
    expect(action).toContain('$metadata.ProductName -cne $config.productName');
    expect(action).toContain('$metadata.ProductVersion -cne $version');
    expect(action).toContain('"version=$version" >> $env:GITHUB_OUTPUT');
    const steps = action.split('\n    - ');
    const requests = steps.filter((step) => step.includes('uses: signpath/github-action-submit-signing-request@'));
    expect(requests).toHaveLength(2);
    for (const request of requests) {
      expect(request).toContain('version: ${{ toJSON(steps.metadata.outputs.version) }}');
    }
    expect(requests[0]).toContain('steps.upload-unsigned-app.outputs.artifact-id');
    expect(requests[1]).toContain('steps.upload-unsigned-bundles.outputs.artifact-id');
    expect(requests[1]).toContain('artifact-configuration-slug: windows-release-bundles');
    expect(action.indexOf('id: metadata')).toBeLessThan(action.indexOf('name: Sign application executable'));
    const bundleIndex = steps.findIndex((step) => step.startsWith('name: Bundle Windows installers\n'));
    expect(steps[bundleIndex]).toContain('tauri -- bundle --ci --no-binary-patching');
    expect(steps.indexOf(requests[0])).toBeLessThan(bundleIndex);
    expect(steps.indexOf(requests[1])).toBeGreaterThan(bundleIndex);
  });
});
