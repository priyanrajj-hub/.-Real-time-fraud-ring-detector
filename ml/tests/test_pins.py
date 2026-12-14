def test_pinned_ml_packages_importable() -> None:
    import fastapi
    import gdown
    import kaggle
    import lightgbm
    import numpy
    import onnx
    import onnxmltools
    import onnxruntime
    import polars
    import shap
    import skl2onnx
    import sklearn
    import uvicorn

    assert polars.__version__ == "2.2.0"
    assert sklearn.__version__ == "1.10.0"
    assert lightgbm.__version__ == "4.7.0"
    assert shap.__version__ == "0.54.1"
    assert onnx.__version__ == "1.23.2"
    assert onnxruntime.__version__ == "1.32.0"
    assert skl2onnx.__version__ == "1.21.0"
    assert onnxmltools.__version__ == "1.17.0"
    assert fastapi.__version__ == "0.168.0"
    assert uvicorn.__version__ == "0.56.0"
    assert numpy.__version__ == "2.5.5"
    assert gdown.__version__ == "6.5.2"
    assert kaggle.__version__ == "2.2.5"
