import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
        '@root': path.resolve(__dirname, '.'),
      },
    },
    build: {
      // Plotly (~4MB) هو الأثقل. كان يُجمَع مع recharts/d3 في حزمة واحدة، ثم
      // صار فصله يدويًّا يخلق دورة بين الحزم (vendor → charts) تُجمّد المكتبة
      // قبل تهيئتها وتمنع الواجهة من الإقلاع. لذلك:
      //  - Plotly فقط في حزمة مستقلة تُطلب عبر LazyPlot عند أول رسم فعلي.
      //  - recharts/d3 يبقيان في الرسم الذي يشتقه Rollup من حزم الصفحات، فلا
      //    يُحمّل Plotly في صفحة ترسم بـrecharts وحدها.
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (/[\\/]node_modules[\\/](react|react-dom|scheduler|react-is)[\\/]/.test(id)) return 'vendor-react';
            if (id.includes('lucide-react')) return 'vendor-icons';
            // مسارات مؤكّدة (package root) وإلا فإن `sql\.js` يلتقط prism-sql.js
            // ويفصل مكوّن Prism عن نواة prismjs فينهار عند أول تحميل.
            if (/[\\/]node_modules[\\/](xlsx|papaparse|sql-formatter|sql\.js)[\\/]/.test(id)) return 'vendor-data';
            // react-plotly.js يُستورد ديناميكيًّا من LazyPlot فقط، وplotly.js هو
            // جسمه الأكبر؛ كلاهما في حزمة لا تُطلب إلا حين يُرسم مخطط Plotly.
            if (/[\\/]node_modules[\\/](plotly\.js|plotly\.js-dist|react-plotly\.js)[\\/]/.test(id)) return 'vendor-plotly';
            return undefined;
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? { ignored: ['**'] } : {},
    },
  };
});
