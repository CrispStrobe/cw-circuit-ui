// 2:1 multiplexer: y = s ? b : a.
module mux2(input a, input b, input s, output y);
  assign y = s ? b : a;
endmodule
