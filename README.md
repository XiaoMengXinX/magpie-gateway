# magpie-gateway

同一个镜像可运行Devin、Cursor、Qoder国际版或Qoder国内版。每个实例用`PROVIDER`选择一个adapter，并配置自己的上游账号和gateway API key。Floway负责选择实例和转换协议。

Gateway通过同一个Git submodule原样引用插件，使用公开的`auth.loader`、`provider.models`、`config`及各adapter需要的登录和`chat.headers` hooks。插件源码来自[magpie-community/plugins](https://github.com/magpie-community/plugins)。

## API

| 接口 | Devin | Cursor、Qoder国际版、Qoder国内版 |
| --- | --- | --- |
| `POST /v1/chat/completions` | 流式和非流式 | 流式和非流式 |
| `POST /v1/messages` | 流式和非流式 | 通过Floway转换 |
| `POST /v1/responses` | 流式和非流式 | Gateway返回404 |
| `GET /v1/models` | Devin插件模型列表 | 对应插件的模型列表 |
| `GET /health` | `status`、`plugin`、`devinKey` | `status`、`plugin`、`provider`、`credentialConfigured` |

除`/health`外，请求需携带`Authorization: Bearer <GATEWAY_API_KEY>`或`x-api-key: <GATEWAY_API_KEY>`。`/health`中的布尔值表示实例已加载凭据。上游账号是否可用以实际API请求为准。客户端提前断开时，gateway会把取消信号传给插件。

## 启动

需要Docker。使用原有Compose方式时，需要Docker Compose 2.30或更新版本。首次checkout后，在仓库根目录初始化submodule并构建镜像。

```bash
git submodule update --init upstream
sh build-image.sh
```

给四个实例各准备一份权限为`0600`的env文件，各自设置不同的`GATEWAY_API_KEY`。下面是各文件所需的值，尖括号内替换为实际凭据。使用`docker run`时，env文件用`KEY=value`原始格式，Devin session token中的`$`会保留。

| env文件 | `PROVIDER` | 上游凭据 |
| --- | --- | --- |
| `.env.devin` | `devin`，也可省略 | `DEVIN_API_KEY=<Devin session token或cog key>` |
| `.env.cursor` | `cursor` | `CURSOR_API_KEY=<Cursor账号API key>`或`CURSOR_ACCESS_TOKEN=<Cursor OAuth access token>`，二选一 |
| `.env.qoder` | `qoder` | `QODER_PAT=<qoder.com PAT>` |
| `.env.qoder-cn` | `qoder-cn` | `QODER_CN_PAT=<qoder.cn PAT>` |

```bash
docker run -d --name magpie-devin --env-file .env.devin -p 127.0.0.1:8790:8790 magpie-gateway:local
docker run -d --name magpie-cursor --env-file .env.cursor -p 127.0.0.1:8791:8790 magpie-gateway:local
docker run -d --name magpie-qoder --env-file .env.qoder -p 127.0.0.1:8792:8790 \
  -v magpie-qoder-credentials:/app/.credentials magpie-gateway:local
docker run -d --name magpie-qoder-cn --env-file .env.qoder-cn -p 127.0.0.1:8793:8790 \
  -v magpie-qoder-cn-credentials:/app/.credentials magpie-gateway:local
```

容器默认监听8790。`PORT`可改容器内端口，端口映射也要相应调整。Floway需要能访问实例地址。同一Docker网络内可用容器名与容器内端口，跨主机使用部署环境提供的受保护地址。

同一实例需要识别多个调用方时，可用`GATEWAY_API_KEYS`配置JSON数组形式的附加key，主key仍由`GATEWAY_API_KEY`提供。Node.js 22及以上可在仓库根目录用`node --env-file=.env.cursor src/main.mjs`等方式运行对应的实例。

## Devin

三个对话接口都支持工具调用和reasoning/thinking，行为如下：

- system prompt放在第一条user消息开头，工具描述放在`<tool_descriptions>`文本块中。Devin对system字段的内容策略更严格，插件按Devin CLI的方式这样发送。
- Messages的每个content block单独作为一条prompt发送，带`cache_control`的block对应Devin的`prompt_cache_options{EPHEMERAL}`。
- Claude的thinking签名只按Devin返回的原样回放，网关不生成也不修改签名。Messages直接使用thinking block的`signature`；Responses把签名和thinking原文一起封装在reasoning item的`encrypted_content`中，客户端只回传这个字段也能还原。
- Responses没有`cache_control`字段，网关自动为instructions和最新一条输入打缓存标记。
- 发给Devin的protobuf消息超过8 KiB时，插件会用gzip压缩。
- 对话必须以user消息或tool result结尾，以assistant结尾的prefill请求返回400。
- Devin的内容策略错误原样以400返回，网关不做关键词过滤或任何绕过。

Chat Completions协议没有可以携带签名的字段，Claude的thinking在这条路径上不回放，`cache_control`也不生效；需要这两项时使用Messages或Responses。Responses只翻译`type: "function"`的工具。

模型按族列出，例如`claude-opus-5-5`、`swe-2`。档位由请求参数选择：Chat Completions用`reasoning_effort`，Messages用`thinking`或`output_config.effort`，Responses用`reasoning.effort`。不指定时使用该模型族的默认档位。

### 原有部署

原有`.env`、`DEVIN_API_KEY`及`PORT`可继续使用。新建`.env`时可以复制`.env.example`，再填入随机的`GATEWAY_API_KEY`。已有Devin凭据可直接设为`DEVIN_API_KEY`。需要浏览器登录时，用Node.js 22或更新版本运行以下命令。

```bash
node sign-in.mjs
```

脚本调用插件自带的浏览器登录（经`app.devin.ai`的PKCE流程，回调地址在本机`127.0.0.1`），成功后把session token写入`.env`的`DEVIN_API_KEY`，不在终端输出token。已有token时也可以直接填入`.env`。

启动并读取本地状态。

```bash
docker compose up -d --wait
curl http://127.0.0.1:8790/health
```

`devinKey`为`true`表示token已配置。

#### 远程登录

浏览器回调监听在运行脚本的机器上。要为无头服务器登录，在本地执行以下命令。

```bash
node sign-in.mjs user@server /path/to/magpie-devin-gateway
```

脚本通过ssh的stdin把token写入服务器上的`.env`，然后在该目录执行`docker compose up -d --wait`。token不会出现在命令行参数中。

`compose.yaml`把端口绑定到`127.0.0.1:8790`。可在本地`compose.override.yaml`增加网桥地址绑定，供其他Compose网络的容器访问。

```yaml
services:
  gateway:
    ports:
      - "172.19.0.1:8790:8790"
```

`WINDSURF_API_SERVER_URL`可选，与Devin CLI的同名变量含义相同。Compose以`format: raw`读取`.env`，保留session token中的`$`。

## Cursor

`CURSOR_API_KEY`走插件的key exchange。`CURSOR_ACCESS_TOKEN`走插件的OAuth credential路径，到期后需要更新配置并重启实例。模型ID以该账号的`/v1/models`为准，保留插件返回的`@上下文档位`后缀。

### 会话与工具

非空的`prompt_cache_key`优先于`x-magpie-cursor-session`，两者都去掉首尾空白。Gateway用已认证的gateway key为有效值做HMAC，再通过插件的`chat.headers` hook传入。插件结合该值和第一条user消息生成conversation ID。两处均为空时，插件为每个Run生成新ID。调用方在同一次工具循环中要保持会话标识和第一条user消息稳定，并原样回传插件输出的工具ID及对应结果。

能续接的Run由原gateway进程持有。把同一工具循环的请求路由到同一进程，保持账号、key、模型和工具定义稳定。插件默认等待一批工具结果最多5分钟，Run最长25分钟。剩余寿命不足10分钟，或重启、超时导致原Run不可用时，插件可从客户端回传的完整历史重建Run。客户端可查看`X-Magpie-Cursor-Continuity`及其诊断原因。

### Usage

Gateway原样转发Chat SSE和非流式JSON中的usage。`prompt_tokens`包含`cached_tokens`和`cache_write_tokens`，两者在`prompt_tokens_details`中列出。Cursor自己的Run、模型调用或用量事件提供实测计数。工具交接时，插件可随该步返回模型调用计数。未及时收到计数时，`magpie_native.accounting=pending`表示这一步待结算，暂报零。`replayed`表示重放的段暂不重复计数。插件在缺少计数时可能估算，native路径在无法测得输入或输出时标记`estimated`，stateless路径的估算可能没有标记。多步Run还可能按比例分配整轮实测用量，单步数值可能是分摊结果。

`magpie_deferred`单列此前步骤的结算量。通过Floway的Messages转换时，标准cache read/write分别映射到`cache_read_input_tokens`和`cache_creation_input_tokens`，`magpie_deferred`和`magpie_native`没有Anthropic映射，也不会计入该路径的Floway标准用量。把Floway账单与Cursor账单对账时应考虑这部分差额。排查时读取gateway的原始Chat SSE。

## Qoder

国际版使用`QoderAuthPlugin`，国内版使用`QoderCNAuthPlugin`。启动时，在对应地区的PAT登录hook中将PAT换成OAuth credential。每个地区通过自己的`provider.models` hook读取账号模型。上游列表暂不可用时，插件可能返回其内置目录。

插件在请求中处理临期或被拒绝的token，通过宿主的`client.auth.set({ path: { id }, body })`保存完整的新credential。`auth.refresh`供有主动续期调度的宿主调用，返回需要合并的字段。本gateway由loader和models hook按需触发续期。默认目录为`.credentials`，可用`QODER_CREDENTIAL_DIR`指定私有可写目录。地区文件分别为`qoder.json`、`qoder-cn.json`，权限`0600`，写入时原子替换。文件含PAT、access token和refresh token。镜像内用命名volume持久化，容器外运行时也要保留该目录。每份credential由单个进程写入，因为上游refresh token只能用一次。

重启时复用已保存的credential。只有配置的PAT变化或本地没有该地区的credential时，启动才走PAT登录。插件在refresh token失效时可用已保存的PAT重新exchange。更换账号时设置新的PAT。凭据文件还保留上游生成的机器标识。

`x-magpie-qoder-session`优先于`prompt_cache_key`、`user`和由system prompt及首条user消息生成的默认值。固定header值可让system prompt改变后的请求仍使用同一个`session_id`。同一个user turn的工具循环会复用进程内的`request_set_id`，新的user turn会建立新task。进程重启后，同一标识仍生成同一个`session_id`，task记录重新建立。

## Floway

以下字段对应核对过的Floway commit `22573b2b69c6669c05aa2899408c41cb0cd7f109`。每个实例创建一个Custom upstream。Base URL填实例根地址，例如`http://magpie-cursor:8790`。API key填该实例的gateway key。启用模型拉取，使用Bearer Auth和`/v1/models`。Cursor和两版Qoder的默认LLM API选择OpenAI Chat Completions，使用默认路径`/v1/chat/completions`。Devin可按使用方启用原生接口。参考[Floway源码](https://github.com/Menci/Floway/tree/22573b2b69c6669c05aa2899408c41cb0cd7f109)。

为客户端使用的模型名创建Model Alias，目标指向对应upstream中的准确模型ID。例如把`cursor-auto`映射到Cursor的`auto`，前提是该账号目录包含`auto`。Qoder两版分别选择自己的目录条目。需要续接Cursor Run的alias指向单一Cursor实例，避免工具循环中途fallback到别的进程。Floway收到Anthropic Messages请求时按目标模型的Chat接口做转换，工具`id`和`tool_use_id`通过转换映射回相同的Chat调用ID。

在Custom upstream的「上游请求标头」添加透传规则。Cursor用`x-magpie-cursor-session`，两版Qoder用`x-magpie-qoder-session`。对应配置项为`ingressHeadersRules`，透传规则的`value`是`null`。客户端每轮发送稳定的header值，例如给Claude Code的`ANTHROPIC_CUSTOM_HEADERS`设置`x-magpie-cursor-session: <该会话的ID>`。为每个并行会话使用独立值，避免把常量写在upstream规则里。需要用Chat body的`prompt_cache_key`时，应保留Floway的该字段。Messages路径使用header传会话ID。

Gateway以其收到的认证key划分Cursor会话。如果Floway把多个客户端归到同一个upstream key，gateway会把它们视为同一调用方。需要隔离时，为各调用方配置不同的upstream key并用Floway模型权限限制可访问的alias或upstream模型。也可分配独立gateway实例。核对过的Floway版本会转发`X-Magpie-Cursor-Continuity`，目标环境仍应检查中间代理是否保留该header。

### 切换前确认

- `/v1/messages/count_tokens`直连gateway返回404。核对过的Floway版本只为Anthropic Messages或Gemini目标选择count_tokens路由，只有Chat端点的Cursor和Qoder实例不能提供该接口。先确认客户端可以在该接口不可用时继续工作，或为计数请求保留支持该能力的上游。
- 直连旧服务的Messages客户端应改用Floway的Anthropic Base URL、Floway key和新模型alias。检查工具ID往返、连续SSE、取消、thinking/signature、`cache_control`及usage的实际表现。Cursor和Qoder实例对原生`/v1/messages`和`/v1/responses`返回404。直连Chat客户端应改用对应实例的key、模型ID和session header。
- 用实际Cursor账号完成一次工具调用与续接，记录continuity、cache read/write和`magpie_deferred`。验证Floway转换后工具ID仍对应，客户端能继续工具循环，并接受重启或过期后的完整历史重建。
- 用两地实际PAT分别验证模型目录、Chat、跨轮session、refresh和挂载volume后的重启。确认地区凭据与路由对应。用现有Devin客户端抽查模型、Messages和Responses。

## 插件版本与更新

交付使用submodule的`d7dae6c289b4cc05085c884b43946bb41361b0da`，其中Devin为`0.1.53`、Cursor为`0.2.78`、Qoder两版为`0.2.94`。`sh build-image.sh`核对submodule checkout与Git index记录的commit，再将该revision写入镜像的`io.magpie.plugins.revision` label。目标服务器需要其他架构时，可传入`--platform linux/amd64`等参数。

要跟踪上游，先检视候选commit及三个包的差异，确认后暂存gitlink并构建。镜像通过构建测试后，将gitlink和必要的兼容改动纳入同一版本提交。发布checkout使用`git submodule update --init upstream`复现记录的版本。

```bash
git submodule update --remote --checkout upstream
git diff --submodule=log -- upstream
git add upstream
sh build-image.sh
```

## 验证

镜像第一阶段运行现有Devin插件回归和gateway fixtures。局部检查也可在本机用Bun运行。Devin的上游测试需要临时HOME，以隔离本机登录状态。

```bash
HOME=$(mktemp -d) bun test ./upstream/packages/devin ./test
```

交付镜像在本地以`linux/amd64`构建通过，294项自动测试通过。Cursor fixture验证HTTP上的工具ID、同Run续接、session优先级及调用方隔离、SSE缓存usage、pending和deferred，以及断开连接后关闭上游Run。Qoder fixture验证两地PAT endpoint、模型hook、session、地区独立存储及轮换后重载credential。Floway行为来自源码核对，实际账号、部署环境和生产切换见验收项。

## 许可证

MIT。`upstream/`中的插件遵循其自身的许可证。
