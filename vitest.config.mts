import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
    plugins: [react()],
    resolve: {
        alias: {
            '@': path.resolve(import.meta.dirname, './src'),
        },
    },
    test: {
        globals: true,
        exclude: ['node_modules', 'dist', '.idea', '.git', '.cache'],
        projects: [
            {
                extends: true,
                test: {
                    name: 'node',
                    environment: 'node',
                    include: [
                        'src/backend/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts}',
                        'src/common/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts}',
                    ],
                    setupFiles: ['./src/test/setup-node.ts'],
                },
            },
            {
                extends: true,
                test: {
                    name: 'jsdom',
                    environment: 'jsdom',
                    include: [
                        'src/fronted/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
                        'src/__tests__/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
                    ],
                    setupFiles: ['./src/test/setup.ts'],
                },
            },
        ],
    },
});
