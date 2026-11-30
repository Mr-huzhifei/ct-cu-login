import { createApp } from 'vue'
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  ConfigProvider,
  Form,
  Input,
  Layout,
  Menu,
  Modal,
  Popconfirm,
  Radio,
  Select,
  Space,
  Table,
  Tag,
} from 'ant-design-vue'
import 'ant-design-vue/dist/reset.css'
import './style.css'
import App from './App.vue'
import router from './router'

const app = createApp(App)

// 只注册项目实际使用的 Ant Design Vue 组件，避免全量插件引入未使用组件。
app.use(Alert)
app.use(AntApp)
app.use(Button)
app.use(Card)
app.use(ConfigProvider)
app.use(Form)
app.use(Input)
app.use(Layout)
app.use(Menu)
app.use(Modal)
app.use(Popconfirm)
app.use(Radio)
app.use(Select)
app.use(Space)
app.use(Table)
app.use(Tag)
app.use(router)
app.mount('#app')
