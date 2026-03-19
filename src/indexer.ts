import * as vscode from 'vscode';

export interface SymbolEntry {
    name: string;
    kind: vscode.SymbolKind;
    location: vscode.Location;
    containerName?: string;
    isDeclaration: boolean;
}

interface PatternDef {
    regex: RegExp;
    kind: vscode.SymbolKind;
    extract: (match: RegExpMatchArray) => { name: string; containerName?: string } | null;
    isDeclaration?: boolean;
}

export const DEFINITION_PATTERNS: PatternDef[] = [
    // Class method: [global] [type] function ClassName::MethodName(
    {
        regex: /^[ \t]*(?:global\s+)?(?:\w+(?:\s+ornull)?\s+)?function\s+(\w+)\s*::\s*(\w+)\s*\(/,
        kind: vscode.SymbolKind.Method,
        extract: (m) => ({ name: m[2], containerName: m[1] }),
    },
    // Function definition: [global] [type] function FuncName(
    {
        regex: /^[ \t]*(?:global\s+)?(?:\w+(?:\s+ornull)?\s+)?function\s+(\w+)\s*\(/,
        kind: vscode.SymbolKind.Function,
        extract: (m) => ({ name: m[1] }),
    },
    // Global function forward declaration: global function FuncName
    {
        regex: /^[ \t]*global\s+function\s+(\w+)\s*$/,
        kind: vscode.SymbolKind.Function,
        extract: (m) => ({ name: m[1] }),
        isDeclaration: true,
    },
    // Struct: [global] struct StructName
    {
        regex: /^[ \t]*(?:global\s+)?struct\s+(\w+)/,
        kind: vscode.SymbolKind.Struct,
        extract: (m) => ({ name: m[1] }),
    },
    // Enum: [global] enum EnumName
    {
        regex: /^[ \t]*(?:global\s+)?enum\s+(\w+)/,
        kind: vscode.SymbolKind.Enum,
        extract: (m) => ({ name: m[1] }),
    },
    // Class: [global] class ClassName
    {
        regex: /^[ \t]*(?:global\s+)?class\s+(\w+)/,
        kind: vscode.SymbolKind.Class,
        extract: (m) => ({ name: m[1] }),
    },
    // Const: [global] const [type] NAME =
    {
        regex: /^[ \t]*(?:global\s+)?const\s+(?:\w+\s+)?(\w+)\s*=/,
        kind: vscode.SymbolKind.Constant,
        extract: (m) => ({ name: m[1] }),
    },
];

export function parseSymbols(text: string, uri: vscode.Uri): SymbolEntry[] {
    const lines = text.split(/\r?\n/);
    const symbols: SymbolEntry[] = [];

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        for (const pattern of DEFINITION_PATTERNS) {
            const match = line.match(pattern.regex);
            if (match) {
                const extracted = pattern.extract(match);
                if (extracted) {
                    const nameOffsetInMatch = match[0].lastIndexOf(extracted.name);
                    if (nameOffsetInMatch < 0) break;
                    const nameStart = (match.index || 0) + nameOffsetInMatch;
                    const range = new vscode.Range(i, nameStart, i, nameStart + extracted.name.length);
                    symbols.push({
                        name: extracted.name,
                        kind: pattern.kind,
                        location: new vscode.Location(uri, range),
                        containerName: extracted.containerName,
                        isDeclaration: pattern.isDeclaration || false,
                    });
                }
                break;
            }
        }
    }

    return symbols;
}

export class SymbolIndex {
    private _byName = new Map<string, SymbolEntry[]>();
    private _byFile = new Map<string, SymbolEntry[]>();
    private _ready: Promise<void>;
    private _resolveReady!: () => void;

    constructor() {
        this._ready = new Promise(resolve => {
            this._resolveReady = resolve;
        });
    }

    get ready(): Promise<void> {
        return this._ready;
    }

    async initialize(): Promise<void> {
        const files = await vscode.workspace.findFiles('**/*.{nut,gnut}');
        const batchSize = 50;
        for (let i = 0; i < files.length; i += batchSize) {
            const batch = files.slice(i, i + batchSize);
            await Promise.all(batch.map(uri => this._indexFile(uri)));
        }
        this._resolveReady();
    }

    async reindexFile(uri: vscode.Uri): Promise<void> {
        this._removeFileSymbols(uri);
        await this._indexFile(uri);
    }

    removeFile(uri: vscode.Uri): void {
        this._removeFileSymbols(uri);
    }

    private _removeFileSymbols(uri: vscode.Uri): void {
        const key = uri.toString();
        const old = this._byFile.get(key);
        if (old) {
            for (const sym of old) {
                const arr = this._byName.get(sym.name);
                if (arr) {
                    const idx = arr.indexOf(sym);
                    if (idx >= 0) arr.splice(idx, 1);
                    if (arr.length === 0) this._byName.delete(sym.name);
                }
            }
            this._byFile.delete(key);
        }
    }

    private async _indexFile(uri: vscode.Uri): Promise<void> {
        let text: string;
        try {
            const bytes = await vscode.workspace.fs.readFile(uri);
            text = Buffer.from(bytes).toString('utf8');
        } catch {
            return;
        }

        const symbols = parseSymbols(text, uri);
        const key = uri.toString();
        this._byFile.set(key, symbols);
        for (const sym of symbols) {
            let arr = this._byName.get(sym.name);
            if (!arr) {
                arr = [];
                this._byName.set(sym.name, arr);
            }
            arr.push(sym);
        }
    }

    getDefinitions(name: string): SymbolEntry[] {
        const entries = this._byName.get(name) || [];
        const definitions = entries.filter(e => !e.isDeclaration);
        return definitions.length > 0 ? definitions : entries;
    }

    getFileSymbols(uri: vscode.Uri): SymbolEntry[] {
        return this._byFile.get(uri.toString()) || [];
    }

    searchSymbols(query: string): SymbolEntry[] {
        const lower = query.toLowerCase();
        const results: SymbolEntry[] = [];
        for (const [name, entries] of this._byName) {
            if (name.toLowerCase().includes(lower)) {
                for (const e of entries) {
                    if (!e.isDeclaration) results.push(e);
                }
            }
        }
        return results;
    }
}
