import os
import json
import hashlib
import hmac
from datetime import datetime
import requests

# ====================== 路径配置 ======================
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
API_CONFIGS_PATH = os.path.join(SCRIPT_DIR, "api_configs.json")
CREDENTIALS_PATH = os.path.join(SCRIPT_DIR, "credentials.json")


# ====================== 配置加载 ======================

def load_api_configs():
    """从外部 JSON 文件加载接口配置"""
    if not os.path.exists(API_CONFIGS_PATH):
        raise FileNotFoundError(f"接口配置文件不存在: {API_CONFIGS_PATH}")
    with open(API_CONFIGS_PATH, "r", encoding="utf-8") as f:
        configs = json.load(f)
    if not configs:
        raise ValueError("接口配置文件为空")
    return configs


def load_credentials():
    """从外部 JSON 文件加载凭证"""
    if not os.path.exists(CREDENTIALS_PATH):
        raise FileNotFoundError(f"凭证文件不存在: {CREDENTIALS_PATH}")
    with open(CREDENTIALS_PATH, "r", encoding="utf-8") as f:
        creds = json.load(f)
    required_keys = ["taobao_app_key", "taobao_app_secret", "taobao_target_app_key", "hjy_app_id", "hjy_app_key", "sid"]
    for key in required_keys:
        val = creds.get(key, "")
        if not val or val.startswith("请填写"):
            raise ValueError(f"凭证 '{key}' 未配置，请在 credentials.json 中填写实际值")
    return creds


def list_apis():
    """列出所有可用的接口配置"""
    configs = load_api_configs()
    result = []
    for name, cfg in configs.items():
        fields_info = []
        for fname, fdef in cfg.get("fields", {}).items():
            fields_info.append({
                "name": fname,
                "required": fdef.get("required", False),
                "serialize": fdef.get("serialize", False),
            })
        result.append({
            "api_name": name,
            "method": cfg["method"],
            "fields": fields_info,
        })
    return result


# ====================== 签名工具方法 ======================

def md5_hex(s):
    """计算MD5哈希"""
    return hashlib.md5(s.encode("utf-8")).hexdigest()


def hmac_md5(data, secret):
    """计算HMAC-MD5"""
    return hmac.new(
        secret.encode("utf-8"),
        data.encode("utf-8"),
        hashlib.md5
    ).hexdigest()


def to_json_array_string(value):
    """将逗号分隔的字符串或列表转换为JSON数组字符串格式
    用于生成hjySign时需要 ["内容"] 格式，而奇门sign需要纯内容
    """
    if isinstance(value, list):
        items = value
    elif isinstance(value, str):
        if not value:
            return "[]"
        items = value.split(",")
    else:
        return f'["{value}"]'
    return "[" + ",".join(f'"{str(item).strip()}"' for item in items) + "]"


def generate_hjy_sign(params, hjy_app_key):
    """生成慧经营hjySign签名
    按key排序拼接 key:value&key:value，拼接app_key后做MD5
    """
    keys = sorted(params.keys())
    parts = []
    for key in keys:
        parts.append(f"{key}:{params[key]}")
    param_str = "&".join(parts)
    sign_str = (param_str + hjy_app_key).replace('"', '').replace(' ', '')
    return md5_hex(sign_str).lower()


def sign_taobao_top(params, secret, sign_method="hmac"):
    """生成奇门sign签名
    hmac模式：按key排序拼接key+value，用HMAC-MD5加密
    md5模式：secret+key排序拼接+secret，用MD5加密
    """
    keys = sorted(params.keys())
    if sign_method == "hmac":
        sb = ""
        for key in keys:
            val = params[key]
            if val is not None and val != "":
                sb += key + str(val)
        return hmac_md5(sb, secret).upper()
    else:
        sb = secret
        for key in keys:
            val = params[key]
            if val is not None and val != "":
                sb += key + str(val)
        sb += secret
        return md5_hex(sb).upper()


# ====================== 通用请求引擎 ======================

def _build_and_send(method, biz_params, creds):
    """构建并发送奇门请求的通用方法"""
    tb_params = {
        "method": method,
        "app_key": creds["taobao_app_key"],
        "target_app_key": creds["taobao_target_app_key"],
        "timestamp": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "format": "json",
        "v": "2.0",
        "sign_method": "hmac",
    }

    all_params = {}
    all_params.update(tb_params)
    all_params.update(biz_params)

    tb_sign = sign_taobao_top(all_params, creds["taobao_app_secret"], "hmac")
    all_params["sign"] = tb_sign

    api_url = "http://332wh0cyoi.api.taobao.com/router/qm"
    response = requests.post(api_url, data=all_params, timeout=30)

    if response.status_code >= 400:
        raise Exception(f"HTTP请求失败: {response.status_code}, {response.text}")

    return response.json()


# ====================== 通用查询入口 ======================

def query(api_name, params, sid=None):
    """通用查询函数，从外部配置文件读取接口定义，自动处理签名和序列化
    
    Args:
        api_name: 接口名称（对应 api_configs.json 中的 key）
        params: 业务参数 dict，key 为字段名，value 为字段值
        sid: 店铺标识，默认 qingbei3
    
    Returns:
        API返回的JSON结果
    """
    # 1. 从外部文件加载接口配置
    api_configs = load_api_configs()
    if api_name not in api_configs:
        available = ", ".join(api_configs.keys())
        raise ValueError(f"未知接口: {api_name}。可用接口: {available}")

    config = api_configs[api_name]
    method = config["method"]
    field_defs = config.get("fields", {})

    # 2. 从外部文件加载凭证
    creds = load_credentials()
    if sid is None:
        sid = creds["sid"]

    # 3. 校验必需参数，构建签名字段和实际请求字段
    hjy_sign_params = {}
    actual_params = {}

    # 自动注入 appId 和 sid
    hjy_sign_params["appId"] = creds["hjy_app_id"]
    hjy_sign_params["sid"] = sid
    actual_params["appId"] = creds["hjy_app_id"]
    actual_params["sid"] = sid

    # 处理业务参数
    for field_name, field_def in field_defs.items():
        if field_name in ["appId", "sid"]:
            continue

        value = params.get(field_name)

        if field_def.get("required", False) and value is None:
            raise ValueError(f"缺少必需参数: {field_name}")

        if value is None:
            continue

        if field_def.get("serialize", False):
            hjy_sign_params[field_name] = to_json_array_string(value)
        else:
            hjy_sign_params[field_name] = str(value)

        actual_params[field_name] = str(value)

    # 4. 生成 hjySign
    hjy_sign = generate_hjy_sign(hjy_sign_params, creds["hjy_app_key"])
    actual_params["hjySign"] = hjy_sign

    # 5. 发送请求
    return _build_and_send(method, actual_params, creds)


# ====================== 便捷函数（向后兼容） ======================

def query_delivery_summary_detail(business_date, summary_no, sid=None):
    """查询慧经营对账发货汇总主单明细（便捷函数）"""
    return query("delivery_summary_main_detail", {
        "businessDate": business_date,
        "summaryNo": summary_no,
    }, sid=sid)


# ====================== 入口 ======================

if __name__ == "__main__":
    import sys

    if len(sys.argv) < 2:
        apis = list_apis()
        print("用法: python main.py <api_name> [param_key param_value ...]")
        print(f"\n可用接口:")
        for api in apis:
            print(f"  {api['api_name']} (method: {api['method']})")
            for f in api['fields']:
                req = "必需" if f['required'] else "可选"
                ser = "签名序列化" if f['serialize'] else "原值"
                print(f"    - {f['name']}: {req}, {ser}")
        sys.exit(0)

    api_configs = load_api_configs()
    api_name = sys.argv[1]

    if api_name not in api_configs:
        print(f"未知接口: {api_name}")
        print(f"可用接口: {', '.join(api_configs.keys())}")
        sys.exit(1)

    # 解析命令行参数为 key-value 对
    params = {}
    i = 2
    while i < len(sys.argv) - 1:
        params[sys.argv[i]] = sys.argv[i + 1]
        i += 2

    result = query(api_name, params)
    print(json.dumps(result, ensure_ascii=False, indent=2))
