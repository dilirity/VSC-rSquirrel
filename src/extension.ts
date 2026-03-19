import * as vscode from 'vscode';
import { SymbolIndex } from './indexer';
import {
    RSquirrelDefinitionProvider,
    RSquirrelReferenceProvider,
    RSquirrelDocumentSymbolProvider,
    RSquirrelWorkspaceSymbolProvider,
} from './providers';

const SELECTOR: vscode.DocumentSelector = { language: 'rsquirrel', scheme: 'file' };

export function activate(context: vscode.ExtensionContext) {
    const index = new SymbolIndex();

    vscode.window.withProgress(
        { location: vscode.ProgressLocation.Window, title: 'Indexing rSquirrel symbols...' },
        () => index.initialize()
    );

    context.subscriptions.push(
        vscode.languages.registerDefinitionProvider(SELECTOR, new RSquirrelDefinitionProvider(index)),
        vscode.languages.registerReferenceProvider(SELECTOR, new RSquirrelReferenceProvider()),
        vscode.languages.registerDocumentSymbolProvider(SELECTOR, new RSquirrelDocumentSymbolProvider()),
        vscode.languages.registerWorkspaceSymbolProvider(new RSquirrelWorkspaceSymbolProvider(index)),
    );

    const watcher = vscode.workspace.createFileSystemWatcher('**/*.{nut,gnut}');
    watcher.onDidChange(uri => index.reindexFile(uri));
    watcher.onDidCreate(uri => index.reindexFile(uri));
    watcher.onDidDelete(uri => index.removeFile(uri));
    context.subscriptions.push(watcher);

    context.subscriptions.push(
        vscode.workspace.onDidSaveTextDocument(doc => {
            if (doc.languageId === 'rsquirrel') {
                index.reindexFile(doc.uri);
            }
        })
    );
}

export function deactivate() {}
