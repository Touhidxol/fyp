import { request } from './client'

export const getTopicStats = (notebookId) =>
    request(`/analytics/topics${notebookId ? `?notebookId=${notebookId}` : ''}`).then((d) => d.topics)