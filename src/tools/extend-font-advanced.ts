import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { FontConfig } from '../types/font';
import { ExtractedGlyph, FontMetadata } from '../types/glyph';
import { generateAdvancedFont } from '../services/font-generator';
import { findSvgFiles } from '../services/file-handler';
import { extractGlyphsFromTTF, mapGlyphNamesWithCSS } from '../services/glyph-extractor';
import { generateCSS, generateTypeScript } from '../services/template-generator';
import fs from 'fs-extra';
import * as path from 'path';

const extendFontAdvancedSchema = z.object({
  existingFontDir: z.string().describe('Directory containing existing font files (.css and .ttf files)'),
  newSvgDirectory: z.string().describe('Directory containing new SVG files to add'),
  fontName: z.string().optional().describe('Font name (will be detected from existing files if not provided)'),
  outputDir: z.string().optional().describe('Output directory (default: same as existing font)'),
  cssPrefix: z.string().optional().describe('CSS class prefix (will be detected from existing CSS if not provided)'),
  generateTypes: z.boolean().optional().describe('Generate TypeScript types (default: true)'),
  preserveMetrics: z.boolean().optional().describe('Preserve original font metrics (default: true)'),
});

export function registerExtendFontAdvancedTool(server: McpServer): void {
  server.tool(
    'extend-font-advanced',
    'Add new SVG icons to an existing font by extracting and preserving original glyphs from TTF file',
    {
      existingFontDir: z.string().describe('Directory containing existing font files (.css and .ttf files)'),
      newSvgDirectory: z.string().describe('Directory containing new SVG files to add'),
      fontName: z.string().optional().describe('Font name (will be detected from existing files if not provided)'),
      outputDir: z.string().optional().describe('Output directory (default: same as existing font)'),
      cssPrefix: z.string().optional().describe('CSS class prefix (will be detected from existing CSS if not provided)'),
      generateTypes: z.boolean().optional().describe('Generate TypeScript types (default: true)'),
      preserveMetrics: z.boolean().optional().describe('Preserve original font metrics (default: true)'),
    },
    async ({ existingFontDir, newSvgDirectory, fontName, outputDir, cssPrefix, generateTypes = true, preserveMetrics = true }) => {
      try {
        if (!(await fs.pathExists(existingFontDir))) {
          return {
            content: [
              {
                type: 'text',
                text: `❌ Existing font directory ${existingFontDir} does not exist`,
              },
            ],
          };
        }

        if (!(await fs.pathExists(newSvgDirectory))) {
          return {
            content: [
              {
                type: 'text',
                text: `❌ New SVG directory ${newSvgDirectory} does not exist`,
              },
            ],
          };
        }

        // Detect font name and CSS prefix from existing files
        let detectedFontName = fontName;
        let detectedCssPrefix = cssPrefix;

        if (!fontName || !cssPrefix) {
          const metadata = await detectFontMetadata(existingFontDir);
          if (!fontName && metadata.fontName) {
            detectedFontName = metadata.fontName;
          }
          if (!cssPrefix && metadata.cssPrefix) {
            detectedCssPrefix = metadata.cssPrefix;
          }
        }

        if (!detectedFontName) {
          return {
            content: [
              {
                type: 'text',
                text: '❌ Could not detect font name. Please provide it explicitly.',
              },
            ],
          };
        }

        if (!detectedCssPrefix) {
          detectedCssPrefix = 'icon';
        }

        const fontConfig: FontConfig = {
          fontName: detectedFontName,
          outputDir: outputDir || existingFontDir,
          cssPrefix: detectedCssPrefix,
          generateTypes,
        };

        // Extract existing glyphs from TTF
        const ttfPath = path.join(existingFontDir, `${detectedFontName}.ttf`);
        const cssPath = path.join(existingFontDir, `${detectedFontName}.css`);

        if (!(await fs.pathExists(ttfPath))) {
          return {
            content: [
              {
                type: 'text',
                text: `❌ TTF file not found: ${ttfPath}`,
              },
            ],
          };
        }

        if (!(await fs.pathExists(cssPath))) {
          return {
            content: [
              {
                type: 'text',
                text: `❌ CSS file not found: ${cssPath}`,
              },
            ],
          };
        }

        // Extract glyphs from TTF
        const extractedGlyphs = await extractGlyphsFromTTF(ttfPath);
        const glyphNameMapping = await mapGlyphNamesWithCSS(cssPath, extractedGlyphs);

        // Find new SVG files
        const newSvgFiles = await findSvgFiles(newSvgDirectory);

        if (newSvgFiles.length === 0) {
          return {
            content: [
              {
                type: 'text',
                text: '❌ No SVG files found in the new SVG directory',
              },
            ],
          };
        }

        // Check for icon name conflicts
        const existingIconNames = new Set(Object.keys(glyphNameMapping));
        const conflictCheck = newSvgFiles.some(file => {
          const iconName = path.basename(file, '.svg');
          return existingIconNames.has(iconName);
        });

        if (conflictCheck) {
          return {
            content: [
              {
                type: 'text',
                text: '❌ Icon name conflicts detected. Some new SVG files have names that already exist in the font.',
              },
            ],
          };
        }

        // Generate the extended font
        const result = await generateAdvancedFont(
          extractedGlyphs,
          glyphNameMapping,
          newSvgFiles,
          fontConfig,
          preserveMetrics
        );

        if (!result.success) {
          return {
            content: [
              {
                type: 'text',
                text: `❌ Failed to extend font: ${result.error}`,
              },
            ],
          };
        }

        return {
          content: [
            {
              type: 'text',
              text: `✅ Font extended successfully!\n\n` +
                    `📊 Statistics:\n` +
                    `- Original icons: ${extractedGlyphs.length}\n` +
                    `- New icons added: ${newSvgFiles.length}\n` +
                    `- Total icons: ${extractedGlyphs.length + newSvgFiles.length}\n\n` +
                    `📁 Output directory: ${fontConfig.outputDir}\n` +
                    `🔤 Font name: ${detectedFontName}\n\n` +
                    `Generated files:\n` +
                    `- ${detectedFontName}.css\n` +
                    `- ${detectedFontName}.ttf\n` +
                    `- ${detectedFontName}.woff\n` +
                    `- ${detectedFontName}.woff2\n` +
                    `${generateTypes ? `- ${detectedFontName}.types.ts\n` : ''}`,
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            {
              type: 'text',
              text: `❌ Error: ${error instanceof Error ? error.message : String(error)}`,
            },
          ],
        };
      }
    },
  );
}

async function detectFontMetadata(dir: string): Promise<FontMetadata> {
  const files = await fs.readdir(dir);
  const cssFile = files.find(f => f.endsWith('.css'));

  if (cssFile) {
    const cssPath = path.join(dir, cssFile);
    const cssContent = await fs.readFile(cssPath, 'utf-8');

    // Extract font name from @font-face
    const fontNameMatch = cssContent.match(/font-family:\s*['"]([^'"]+)['"]/);
    const fontName = fontNameMatch ? fontNameMatch[1] : undefined;

    // Extract CSS prefix
    const prefixMatch = cssContent.match(/\.([a-zA-Z0-9_-]+):before/);
    const cssPrefix = prefixMatch ? prefixMatch[1].split('-')[0] : 'icon';

    return { fontName, cssPrefix };
  }

  return { fontName: undefined, cssPrefix: 'icon' };
}