import { Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { App, ConfigProvider, Flex, Layout, Typography } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import { TODAY_LABEL } from '../shared/clock';
import { WebMCPProvider } from '../webmcp';
import { TicketsPage } from './TicketsPage';

dayjs.locale('zh-cn');

/** The compared group, see README. C and D turn on the tools built into antd. */
const group = new URLSearchParams(window.location.search).get('group') ?? 'A';
const Provider = group === 'C' || group === 'D' ? WebMCPProvider : Fragment;

createRoot(document.getElementById('root')!).render(
  <Provider>
    <ConfigProvider locale={zhCN}>
      <App>
        <Layout style={{ minHeight: '100vh' }}>
          <Layout.Content style={{ padding: 24, background: '#fff' }}>
            <Flex justify="space-between" align="baseline">
              <Typography.Title level={3}>客服工单系统</Typography.Title>
              <Typography.Text type="secondary">今天：{TODAY_LABEL}</Typography.Text>
            </Flex>
            <TicketsPage agentTools={group === 'B'} extraTools={group === 'D'} />
          </Layout.Content>
        </Layout>
      </App>
    </ConfigProvider>
  </Provider>,
);
