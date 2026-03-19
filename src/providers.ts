import * as vscode from 'vscode';
import { SymbolIndex, SymbolEntry, parseSymbols } from './indexer';

export class RSquirrelDefinitionProvider implements vscode.DefinitionProvider {
    constructor(private index: SymbolIndex) {}

    async provideDefinition(
        document: vscode.TextDocument,
        position: vscode.Position,
        _token: vscode.CancellationToken
    ): Promise<vscode.Location[] | null> {
        const wordRange = document.getWordRangeAtPosition(position);
        if (!wordRange) return null;
        const word = document.getText(wordRange);
        if (!word) return null;

        await this.index.ready;
        const entries = this.index.getDefinitions(word);
        if (entries.length === 0) return null;
        return entries.map(e => e.location);
    }
}

export class RSquirrelReferenceProvider implements vscode.ReferenceProvider {
    async provideReferences(
        document: vscode.TextDocument,
        position: vscode.Position,
        _context: vscode.ReferenceContext,
        token: vscode.CancellationToken
    ): Promise<vscode.Location[]> {
        const wordRange = document.getWordRangeAtPosition(position);
        if (!wordRange) return [];
        const word = document.getText(wordRange);
        if (!word) return [];

        const files = await vscode.workspace.findFiles('**/*.{nut,gnut}');
        const locations: vscode.Location[] = [];
        const batchSize = 50;
        for (let b = 0; b < files.length; b += batchSize) {
            if (token.isCancellationRequested) break;
            const batch = files.slice(b, b + batchSize);
            await Promise.all(batch.map(async (uri) => {
                if (token.isCancellationRequested) return;
                try {
                    const bytes = await vscode.workspace.fs.readFile(uri);
                    const text = Buffer.from(bytes).toString('utf8');
                    const lines = text.split(/\r?\n/);
                    for (let i = 0; i < lines.length; i++) {
                        const line = lines[i];
                        let idx = 0;
                        while (true) {
                            const pos = line.indexOf(word, idx);
                            if (pos < 0) break;
                            const before = pos > 0 ? line.charCodeAt(pos - 1) : 32;
                            const after = pos + word.length < line.length
                                ? line.charCodeAt(pos + word.length)
                                : 32;
                            if (!isWordChar(before) && !isWordChar(after)) {
                                locations.push(new vscode.Location(
                                    uri,
                                    new vscode.Range(i, pos, i, pos + word.length)
                                ));
                            }
                            idx = pos + 1;
                        }
                    }
                } catch {
                    // skip unreadable files
                }
            }));
        }

        return locations;
    }
}

export class RSquirrelDocumentSymbolProvider implements vscode.DocumentSymbolProvider {
    provideDocumentSymbols(
        document: vscode.TextDocument,
        _token: vscode.CancellationToken
    ): vscode.DocumentSymbol[] {
        const symbols = parseSymbols(document.getText(), document.uri);
        return symbols
            .filter(s => !s.isDeclaration)
            .map(s => {
                const line = s.location.range.start.line;
                const lineRange = document.lineAt(line).range;
                const displayName = s.containerName
                    ? `${s.containerName}::${s.name}`
                    : s.name;
                return new vscode.DocumentSymbol(
                    displayName,
                    '',
                    s.kind,
                    lineRange,
                    s.location.range
                );
            });
    }
}

export class RSquirrelWorkspaceSymbolProvider implements vscode.WorkspaceSymbolProvider {
    constructor(private index: SymbolIndex) {}

    async provideWorkspaceSymbols(
        query: string,
        _token: vscode.CancellationToken
    ): Promise<vscode.SymbolInformation[]> {
        if (!query) return [];
        await this.index.ready;
        const entries = this.index.searchSymbols(query);
        return entries.slice(0, 100).map(e =>
            new vscode.SymbolInformation(
                e.name,
                e.kind,
                e.containerName || '',
                e.location
            )
        );
    }
}

function isWordChar(charCode: number): boolean {
    return (charCode >= 97 && charCode <= 122) ||  // a-z
           (charCode >= 65 && charCode <= 90) ||   // A-Z
           (charCode >= 48 && charCode <= 57) ||   // 0-9
           charCode === 95;                         // _
}
