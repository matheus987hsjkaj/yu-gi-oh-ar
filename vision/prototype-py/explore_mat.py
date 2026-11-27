import cv2, numpy as np, sys
im = cv2.imread(sys.argv[1]); h,w = im.shape[:2]
hsv = cv2.cvtColor(im, cv2.COLOR_BGR2HSV)
# amostras de cor em pontos conhecidos
for name,(x,y) in {"moldura_dourada":(40,20),"fundo_preto":(430,350),"monster":(330,230),"banished":(90,360)}.items():
    print(name, im[y,x].tolist(), hsv[y,x].tolist())
