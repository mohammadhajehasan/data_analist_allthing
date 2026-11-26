import { useEffect } from 'react';
import type { Dataset } from '../types';
import { useApp } from '../context/AppContext';

/**
 * صفوف المجموعة النشطة تُجلب عند فتح صفحة تحتاجها فعلًا — لا في الإقلاع.
 * يستدعيه كل سطح يحسب على الصفوف (مستكشف، توصيف، NL2SQL، تنظيف، تنبؤ).
 */
export const useActiveDatasetRows = (dataset?: Dataset) => {
  const { loadDatasetRows } = useApp();
  useEffect(() => {
    if (!dataset?.id) return;
    if (dataset.dataLoaded || dataset.dataLoading) return;
    void loadDatasetRows(dataset.id);
  }, [dataset?.id, dataset?.dataLoaded, dataset?.dataLoading, loadDatasetRows]);
};
